// What connecting one tool server is made of besides the connection: its time limit, its list of tools, and what a
// failure says about it.
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { BotToolServer } from '../../shared/bot-tools'
import type { PelagoCompanyToolProblem } from '../../shared/ztc-bots/pelago-company-tool'
import { isServerWithoutKey } from '../../shared/ztc-bots/pelago-tool-server-refs'
import { companyToolStates, noteToolResult } from '../bots/pelago-company-tools/pelago-company-tool-state'
import { toolServerProblem } from '../bots/pelago-company-tools/pelago-company-tool-use'
import { toolReasonDetail } from '../bots/pelago-company-tools/pelago-tool-reason'
import { giveLateSignIn } from '../bots/tool-oauth/bot-tool-late-sign-in'
import { PELAGO_DIRECT_MAX_MCP_TOOLS_PER_SERVER, type McpToolAnnotations } from './pelago-direct-mcp-schema'

/** For an address, which answers at once or not at all. */
export const CONNECT_TIMEOUT_MS = 15_000
/** For a program: it may fetch its package first or read a lot before it answers. No turn waits for it. */
export const PROGRAM_START_TIMEOUT_MS = 90_000
const LIST_TOOLS_MAX_PAGES = 4

export const connectTimeoutOf = (server: BotToolServer): number =>
  'url' in server ? CONNECT_TIMEOUT_MS : PROGRAM_START_TIMEOUT_MS

export type RawMcpListedTool = {
  name: string
  description?: string
  inputSchema?: unknown
  annotations?: McpToolAnnotations
}

/** `problem`: what it says about the server; null when it says nothing. */
export class DirectMcpConnectError extends Error {
  constructor(
    message: string,
    readonly problem: PelagoCompanyToolProblem | null,
    /** What the tool itself said, for a row in any language; the message may be Pelago's own English. */
    readonly detail?: string
  ) {
    super(message)
  }
}

export function buildCombinedSignal(
  timeoutMs: number,
  parent?: AbortSignal
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController()
  const onParentAbort = (): void => controller.abort(parent?.reason ?? new Error('Aborted'))
  if (parent) {
    if (parent.aborted) {
      controller.abort(parent.reason ?? new Error('Aborted'))
    } else {
      parent.addEventListener('abort', onParentAbort, { once: true })
    }
  }
  const timer = setTimeout(() => {
    controller.abort(new Error(`MCP operation timed out after ${timeoutMs}ms.`))
  }, timeoutMs)
  timer.unref()
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer)
      parent?.removeEventListener('abort', onParentAbort)
    }
  }
}

export async function listServerToolsBounded(
  client: Client,
  signal: AbortSignal,
  timeout: number
): Promise<RawMcpListedTool[]> {
  const collected: RawMcpListedTool[] = []
  let cursor: string | undefined
  for (let page = 0; page < LIST_TOOLS_MAX_PAGES; page += 1) {
    const res = await client.listTools(cursor ? { cursor } : undefined, {
      signal,
      timeout
    })
    for (const tool of res.tools) {
      if (collected.length >= PELAGO_DIRECT_MAX_MCP_TOOLS_PER_SERVER) {
        return collected
      }
      collected.push({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations
          ? {
              readOnlyHint: tool.annotations.readOnlyHint,
              destructiveHint: tool.annotations.destructiveHint,
              idempotentHint: tool.annotations.idempotentHint,
              openWorldHint: tool.annotations.openWorldHint
            }
          : undefined
      })
    }
    if (!res.nextCursor) {
      break
    }
    cursor = res.nextCursor
  }
  return collected
}

/** Notes why the server is not there. One saved without a sign-in that asks for one gets it on this occasion. */
export async function connectFailure(
  at: {
    server: BotToolServer
    listFolder: string | undefined
    notedId: string | null
    /** Asked through the relay, which saw the answer of the server itself. */
    isRelayed: boolean
    isStopped: boolean
    /** How long its program took to fail. */
    startMs?: number
  },
  error: unknown,
  words: string
): Promise<DirectMcpConnectError> {
  let problem = toolServerProblem(at.server, error)
  if (problem === 'secret_missing' && at.listFolder && isServerWithoutKey(at.server)) {
    const given = await giveLateSignIn(at.listFolder, at.server)
    problem = given === 'sign-in' ? 'sign_in_needed' : problem
  }
  const detail = toolReasonDetail(error, words)
  if (!at.notedId || !problem || at.isStopped) {
    return new DirectMcpConnectError(words, problem, detail)
  }
  const tool = { kind: 'tool_server' as const, id: at.notedId }
  if (at.isRelayed && problem !== 'sign_in_needed') {
    const [seen] = await companyToolStates().reachOf([tool])
    if (seen?.state === 'fails') {
      return new DirectMcpConnectError(seen.detail ?? words, seen.problem ?? problem, seen.detail)
    }
  }
  noteToolResult(tool, {
    ok: false,
    problem,
    ...(detail ? { detail } : {}),
    ...(at.startMs === undefined ? {} : { startMs: at.startMs })
  })
  return new DirectMcpConnectError(words, problem, detail)
}
