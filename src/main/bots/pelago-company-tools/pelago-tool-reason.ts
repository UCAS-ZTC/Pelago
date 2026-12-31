// Why a tool server is not there when Pelago itself knows the reason. It is kept as a kind, which every window says in
// its own language; the English message is for the log only.
import type { PelagoCompanyToolProblem } from '../../../shared/ztc-bots/pelago-company-tool'
import { SavedKeyError } from './pelago-saved-key-error'

export class ToolReasonError extends Error {
  constructor(
    message: string,
    readonly problem: PelagoCompanyToolProblem,
    /** A name or a path that belongs to it, never a sentence. */
    readonly detail?: string
  ) {
    super(message)
  }
}

/** What the guard for addresses says, which serves the models too. */
function reasonOfAddress(message: string): ToolReasonError {
  if (/private network access/.test(message)) {
    return new ToolReasonError(message, 'network_blocked')
  }
  return new ToolReasonError(message, /addresses for/.test(message) ? 'unreachable' : 'address_refused')
}

export function toolReasonOf(error: unknown): ToolReasonError | null {
  let current = error
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    if (current instanceof ToolReasonError) {
      return current
    }
    if (current.name === 'ModelFabricAddressBlockedError') {
      return reasonOfAddress(current.message)
    }
    current = current.cause
  }
  return null
}

/** What the connection says when the program at its other end is gone or silent; it says nothing about the reason. */
const SAYS_NO_REASON =
  /^(?:MCP error -32\d+: )?(?:Error: )?(?:Connection closed|Request timed out|MCP operation timed out after \d+ms\.|The server\u2019s process has ended\.)$/

/** `words` of the tool's own program or address; undefined when Pelago or the connection only put it into English. */
export function toolReasonDetail(error: unknown, words: string): string | undefined {
  if (error instanceof SavedKeyError) {
    return undefined
  }
  const reason = toolReasonOf(error)
  return reason ? reason.detail : SAYS_NO_REASON.test(words.trim()) ? undefined : words
}
