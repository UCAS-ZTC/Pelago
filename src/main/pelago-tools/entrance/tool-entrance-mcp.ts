// The tool entrance's side of MCP: JSON-RPC over plain HTTP answers, without sessions or event streams, which is all
// that Antigravity and Codex need for tools.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PelagoEmployeeToolRunResult } from '../../../shared/ztc-bots/pelago-employee-tool-contract'
import { TOOL_ENTRANCE_SERVER } from '../../../shared/ztc-bots/pelago-tool-entrance'
import { ENTRANCE_INSTRUCTIONS } from './tool-entrance-words'

const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const METHOD_NOT_FOUND = -32601
const INVALID_PARAMS = -32602
const INVALID_REQUEST = -32600
const PARSE_ERROR = -32700
const INTERNAL_ERROR = -32603

export type EntranceMcpTool = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: { readOnlyHint: boolean }
}

export type EntranceToolAnswer = PelagoEmployeeToolRunResult

export type EntranceMcpPorts = {
  version: string
  tools: () => Promise<readonly EntranceMcpTool[]>
  /** Null: there is no such tool here. */
  call: (name: string, args: Record<string, unknown>) => Promise<EntranceToolAnswer | null>
}

type Id = string | number
type Reply = { jsonrpc: '2.0'; id: Id | null } & (
  | { result: unknown }
  | { error: { code: number; message: string } }
)

const isFields = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const failed = (id: Id | null, code: number, message: string): Reply => ({
  jsonrpc: '2.0',
  id,
  error: { code, message }
})

async function resultOf(
  id: Id,
  method: string,
  params: Record<string, unknown>,
  ports: EntranceMcpPorts
): Promise<Reply> {
  const done = (result: unknown): Reply => ({ jsonrpc: '2.0', id, result })
  switch (method) {
    case 'initialize': {
      const asked = params.protocolVersion
      return done({
        protocolVersion: PROTOCOL_VERSIONS.find((version) => version === asked) ?? PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: TOOL_ENTRANCE_SERVER, version: ports.version },
        instructions: ENTRANCE_INSTRUCTIONS
      })
    }
    case 'ping':
      return done({})
    case 'tools/list':
      return done({ tools: await ports.tools() })
    case 'tools/call': {
      const { name, arguments: args = {} } = params
      if (typeof name !== 'string' || !isFields(args)) {
        return failed(id, INVALID_PARAMS, 'A tool call needs a name and an object of arguments.')
      }
      const answer = await ports.call(name, args)
      return answer
        ? done({
            content: [
              { type: 'text', text: answer.text },
              ...(answer.images ?? []).map(({ mediaType, data }) => ({
                type: 'image',
                mimeType: mediaType,
                data
              }))
            ],
            isError: answer.isError
          })
        : failed(id, INVALID_PARAMS, 'There is no such tool here.')
    }
    default:
      return failed(id, METHOD_NOT_FOUND, 'Not supported here.')
  }
}

/** The reply to one message; null for a notification or an answer, which get none. */
async function replyTo(message: unknown, ports: EntranceMcpPorts): Promise<Reply | null> {
  if (!isFields(message)) {
    return failed(null, INVALID_REQUEST, 'Not a JSON-RPC message.')
  }
  const { id, method } = message
  if (typeof method !== 'string' || (typeof id !== 'string' && typeof id !== 'number')) {
    return null
  }
  try {
    return await resultOf(id, method, isFields(message.params) ? message.params : {}, ports)
  } catch (error) {
    console.warn(`[tool-entrance] ${method} failed`, error)
    return failed(id, INTERNAL_ERROR, 'Pelago could not answer this request.')
  }
}

export async function answerEntranceRequest(
  req: IncomingMessage,
  res: ServerResponse,
  body: Buffer | undefined,
  ports: EntranceMcpPorts
): Promise<void> {
  const send = (status: number, value?: unknown, headers: Record<string, string> = {}): void => {
    if (res.destroyed || res.headersSent) {
      return
    }
    res.writeHead(status, {
      ...(value === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers
    })
    res.end(value === undefined ? undefined : JSON.stringify(value))
  }
  if (req.method !== 'POST') {
    send(405, { error: 'Method not allowed.' }, { allow: 'POST' })
    return
  }
  let message: unknown
  try {
    message = JSON.parse(body?.toString('utf8') ?? '')
  } catch {
    send(400, failed(null, PARSE_ERROR, 'Parse error'))
    return
  }
  const isBatch = Array.isArray(message)
  const replies = (
    await Promise.all((isBatch ? (message as unknown[]) : [message]).map((one) => replyTo(one, ports)))
  ).filter((reply) => reply !== null)
  if (replies.length === 0) {
    send(202)
    return
  }
  send(200, isBatch ? replies : replies[0])
}
