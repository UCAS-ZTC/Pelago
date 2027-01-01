// Reads from an answer or an error what it says about the tool, and notes it. What says nothing about the tool (the
// employee may not use it, the call was stopped, a rule of Pelago turned it down) is not noted.
import type { BotToolServer } from '../../../shared/bot-tools'
import type { PelagoCompanyToolProblem } from '../../../shared/ztc-bots/pelago-company-tool'
import { hasToolServerVaultRefs, isServerWithoutKey } from '../../../shared/ztc-bots/pelago-tool-server-refs'
import { toolCallerName } from '../../mcp-servers/tool-caller-scope'
import { botToolEntries, readBotToolsSnapshot } from '../bot-tools-file'
import type { BotToolEntry } from '../bot-tool-entry-extras'
import { botToolsEpoch } from '../bot-tools-revision'
import { MCP_HOST_LIST_RELAY_OWNER } from '../tool-relay/bot-tool-relay-grants'
import { SIGN_IN_NEEDED } from '../tool-relay/bot-tool-relay-sign-in-answer'
import { noteToolResult, type CompanyToolResult } from './pelago-company-tool-state'
import { SavedKeyError } from './pelago-saved-key-error'
import { toolReasonDetail, toolReasonOf } from './pelago-tool-reason'

const NOT_REACHED = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE',
  'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'ERR_TLS_CERT_ALTNAME_INVALID', 'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
])

function codesOf(error: unknown, depth = 0): (string | number)[] {
  if (typeof error !== 'object' || error === null || depth > 3) {
    return []
  }
  const own = 'code' in error && (typeof error.code === 'string' || typeof error.code === 'number') ? [error.code] : []
  return [...own, ...('cause' in error ? codesOf(error.cause, depth + 1) : [])]
}

/** Null when the error is not about the way to the tool or its password. */
export function connectionProblem(error: unknown): PelagoCompanyToolProblem | null {
  const codes = codesOf(error)
  const text = error instanceof Error ? error.message : ''
  // The relay's answer carries the same code as a request that timed out.
  if (text.includes(SIGN_IN_NEEDED)) {
    return 'sign_in_needed'
  }
  if (codes.includes('ETIMEDOUT') || codes.includes(-32_001) || /timed out/i.test(text)) {
    return 'timed_out'
  }
  if (codes.includes(401) || codes.includes(403) || /\bHTTP 40[13]\b|token exchange failed \(HTTP 400\)/.test(text)) {
    return 'secret_refused'
  }
  const isNotReached =
    codes.some((code) => typeof code === 'string' && NOT_REACHED.has(code)) ||
    /fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|socket hang up|could not be resolved|connection reset/i.test(text)
  return isNotReached ? 'unreachable' : null
}

const byEmployee = (botId: string | null | undefined): Pick<CompanyToolResult, 'use'> => {
  const name = botId && botId !== MCP_HOST_LIST_RELAY_OWNER ? toolCallerName(botId) : null
  return botId && name ? { use: { botId, name } } : {}
}

/** An answer of a web service: only a refused key speaks against it. */
export function noteServiceAnswer(id: string, status: number, botId?: string | null): void {
  const isRefused = status === 401 || status === 403
  noteToolResult(
    { kind: 'web_service', id },
    { ok: !isRefused, ...(isRefused ? { problem: 'secret_refused' as const, detail: `HTTP ${status}` } : {}), ...byEmployee(botId) }
  )
}

/** `words` are already cleaned of passwords. */
export function noteServiceError(id: string, error: unknown, words: string, botId?: string | null): void {
  const problem = connectionProblem(error)
  if (problem) {
    noteToolResult({ kind: 'web_service', id }, { ok: false, problem, detail: words, ...byEmployee(botId) })
  }
}

export function noteServerAnswer(
  id: string | null | undefined,
  options: { usedBy?: string | null; startMs?: number } = {}
): void {
  if (id) {
    const took = options.startMs === undefined ? {} : { startMs: options.startMs }
    noteToolResult({ kind: 'tool_server', id }, { ok: true, ...took, ...byEmployee(options.usedBy) })
  }
}

/** Why a tool server did not start or answer; null when that says nothing about it. */
export function toolServerProblem(server: BotToolServer, error: unknown): PelagoCompanyToolProblem | null {
  if (error instanceof SavedKeyError) {
    // Any other code is about who asked, not about the tool.
    return error.code === 'missing_secret' || error.code === 'not_found' ? 'secret_missing' : null
  }
  const reason = toolReasonOf(error)
  if (reason) {
    return reason.problem
  }
  const text = error instanceof Error ? error.message : ''
  if (/\babort|revoked|permissions changed|access is disabled|Session closed/i.test(text)) {
    return null
  }
  const problem = connectionProblem(error)
  if (problem === 'secret_refused' && isServerWithoutKey(server)) {
    return 'secret_missing'
  }
  if (problem === 'unreachable' && isOnThisComputer(server)) {
    return 'not_running'
  }
  return problem ?? ('url' in server ? 'other' : 'does_not_start')
}

const isOnThisComputer = (server: BotToolServer): boolean =>
  'url' in server && URL.canParse(server.url) && /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/.test(new URL(server.url).hostname)

export function noteServerError(
  id: string | null | undefined,
  server: BotToolServer,
  error: unknown,
  words: string,
  options: { usedBy?: string | null } = {}
): void {
  const problem = id ? toolServerProblem(server, error) : null
  if (id && problem) {
    const detail = toolReasonDetail(error, words)
    noteToolResult(
      { kind: 'tool_server', id },
      { ok: false, problem, ...(detail ? { detail } : {}), ...byEmployee(options.usedBy) }
    )
  }
}

/** The tool of one employee alone, which has no id in this computer's list. */
export const ownToolId = (botId: string, name: string): string => `own:${botId}:${name}`

/** A call came for a server whose sign-in is missing or over. */
export async function noteSignInNeeded(folder: string, credentialId: string): Promise<void> {
  const entries = await listedToolServers(folder).catch(() => [])
  const id = idOfToolServer(entries.find(({ server }) => 'url' in server && server.credential === credentialId))
  if (id) {
    noteToolResult({ kind: 'tool_server', id }, { ok: false, problem: 'sign_in_needed' })
  }
}

let listed: { folder: string; epoch: number; entries: Promise<BotToolEntry[]> } | null = null

/** The list of tool servers, read again only after Pelago wrote it. */
export function listedToolServers(folder: string): Promise<BotToolEntry[]> {
  const epoch = botToolsEpoch(folder)
  if (listed?.folder !== folder || listed.epoch !== epoch) {
    const entries = readBotToolsSnapshot(folder).then(botToolEntries)
    listed = { folder, epoch, entries }
    entries.catch(() => {
      listed = null
    })
  }
  return listed.entries
}

export const idOfToolServer = (entry: BotToolEntry | undefined): string | null =>
  typeof entry?.extras.id === 'string' ? entry.extras.id : null

/** Whether the relay stands between the agents and this server, so that it sees every call. */
export const isRelayed = ({ server, extras }: BotToolEntry): boolean =>
  'url' in server
    ? server.credential !== undefined
    : extras.sharedProcess === true || server.cwd !== undefined || hasToolServerVaultRefs(server)

const isToolCall = (body: Uint8Array | undefined): boolean =>
  body !== undefined && /"method"\s*:\s*"tools\/call"/.test(Buffer.from(body).toString('utf8', 0, 65_536))

/** One request through the relay, noted under the server it went to. */
export async function watchRelayed(
  call: { owner: string; scope: 'bot' | 'host'; folder: string; credentialId: string; isRenewable: boolean; body?: Uint8Array; signal: AbortSignal },
  send: () => Promise<Response>
): Promise<Response> {
  if (call.scope !== 'host') {
    return send()
  }
  const entries = await listedToolServers(call.folder).catch(() => [])
  const entry = entries.find(({ server }) => 'url' in server && server.credential === call.credentialId)
  const id = idOfToolServer(entry)
  const usedBy = isToolCall(call.body) ? { usedBy: call.owner } : {}
  try {
    const answer = await send()
    if (answer.status === 401 && call.isRenewable) {
      // The sign-in is renewed and the call sent again.
      return answer
    }
    if (entry && (answer.status === 401 || answer.status === 403 || answer.status >= 500)) {
      const words = `HTTP ${answer.status}`
      noteServerError(id, entry.server, new Error(words), words, usedBy)
    } else {
      noteServerAnswer(id, usedBy)
    }
    return answer
  } catch (error) {
    if (entry && !call.signal.aborted) {
      const problem = /in time/.test(error instanceof Error ? error.message : '') ? 'timed_out' : 'unreachable'
      noteToolResult({ kind: 'tool_server', id: id ?? '' }, { ok: false, problem, ...byEmployee(usedBy.usedBy) })
    }
    throw error
  }
}

/** The employee, when the request calls a tool. */
export const callerOf = (owner: string, body: Uint8Array | undefined): string | null =>
  isToolCall(body) ? owner : null
