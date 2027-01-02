// What a card in an employee's chat offers: an answer for this one time. "For this session" would let later calls pass
// without the company's rules, and nobody would see it.
import type { CodexAppServerServerRequest } from '../../app-server/codex-app-server-connection-types'
import { readRecord } from '../../app-server/codex-item-field-readers'
import {
  CODEX_COMMAND_APPROVAL_METHOD,
  CODEX_FILE_CHANGE_APPROVAL_METHOD,
  CODEX_MCP_ELICITATION_METHOD
} from './codex-prompt-registry'
import { CODEX_APPROVAL_DECISIONS } from './codex-structured-prompt-replies'

export function onlyForThisTime(request: CodexAppServerServerRequest): CodexAppServerServerRequest {
  const params = readRecord(request.params)
  if (request.method === CODEX_MCP_ELICITATION_METHOD) {
    const meta = readRecord(params._meta)
    return 'persist' in meta
      ? { ...request, params: { ...params, _meta: { ...meta, persist: null } } }
      : request
  }
  if (
    request.method !== CODEX_COMMAND_APPROVAL_METHOD &&
    request.method !== CODEX_FILE_CHANGE_APPROVAL_METHOD
  ) {
    return request
  }
  const offered: readonly unknown[] = Array.isArray(params.availableDecisions)
    ? params.availableDecisions
    : CODEX_APPROVAL_DECISIONS
  const once = ['accept', 'decline', 'cancel'].filter((decision) => offered.includes(decision))
  return once.length > 0 ? { ...request, params: { ...params, availableDecisions: once } } : request
}

/** Only ever for this one call: never "for this session". */
export function replyTo(method: string, allowed: boolean): Record<string, unknown> {
  if (method !== CODEX_MCP_ELICITATION_METHOD) {
    return { decision: allowed ? 'accept' : 'decline' }
  }
  return allowed
    ? { action: 'accept', content: null, _meta: null }
    : { action: 'cancel', content: null, _meta: { codex_approval_cancellation_reason: 'user' } }
}
