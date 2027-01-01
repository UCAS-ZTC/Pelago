// What an employee types into a program that runs already. Codex asks about the program only, never about the text.
import type { BoundedMap } from '../../../../shared/collections/bounded-map'
import { readString } from '../../app-server/codex-item-field-readers'
import { innerCodexCommand } from './codex-employee-action-reader'

const TYPED_METHOD = 'item/commandExecution/terminalInteraction'
const OUTPUT_METHOD = 'item/commandExecution/outputDelta'
/** The program asks for a password: what follows is one. */
const ASKS_FOR_PASSWORD_RE =
  /(?:password|passphrase|passcode|\bpin\b|\btoken\b|\bsecret\b|\u5bc6\u7801|\u5bc6\u78bc|\u53e3\u4ee4)[^\r\n]{0,80}[:\uff1a]\s*$/i
const TAIL_CHARS = 200

/** The text typed just now. 'nothing': an event of a running program without one; 'other': no such event. */
export function readCodexTyping(
  method: string,
  params: Record<string, unknown>,
  running: BoundedMap<string, Record<string, unknown>>
): { callId: string; program: string; text: string } | 'nothing' | 'other' {
  if (method !== TYPED_METHOD && method !== OUTPUT_METHOD) {
    return 'other'
  }
  const callId = readString(params, 'itemId')
  const item = callId ? running.get(callId) : undefined
  if (!callId || !item) {
    return 'nothing'
  }
  const shown = typeof item.shown === 'string' ? item.shown : ''
  if (method === OUTPUT_METHOD) {
    const more = typeof params.delta === 'string' ? params.delta : ''
    running.set(callId, { ...item, shown: (shown + more).slice(-TAIL_CHARS) })
    return 'nothing'
  }
  const typed = typeof params.stdin === 'string' ? params.stdin.trim() : ''
  if (typed === '' || typed === '\u0003') {
    return 'nothing'
  }
  running.set(callId, { ...item, shown: '' })
  return {
    callId,
    program: innerCodexCommand(typeof item.command === 'string' ? item.command : ''),
    text: ASKS_FOR_PASSWORD_RE.test(shown) ? '(a password, left out)' : typed
  }
}
