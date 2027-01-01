// Reads a request for a manager (`pelago-approval-request-prompt.ts`) back into who asks and for what.
// The two files change together: `pelago-approval-desk.test.ts` reads every prompt the builder makes.
import {
  boldLine,
  nextFence,
  type PelagoNoticeText,
  quotedCode
} from './pelago-notice-text'

/** What the manager reads when nothing names the work; a person is shown nothing instead. */
export const UNNAMED_TASK = 'the task you know them to work on'

const HEADER_RE = /^\[Pelago Approval Request \u00b7 (notes|work) \u00b7 P-[^\]\n]*? \u00b7 From: ([^\]\n]*)\]$/

/** Which request a message puts to a manager; null for any other message. */
export const requestInApprovalNotice = (text: string): string | null =>
  HEADER_RE.test(text.split('\n', 1)[0] ?? '') ? (/ \u00b7 (P-\S+) \u00b7 /.exec(text)?.[1] ?? null) : null

/** Null for a header the builder does not write. */
export function readApprovalNotice(text: string): PelagoNoticeText | null {
  const lines = text.split('\n')
  const header = HEADER_RE.exec(lines[0] ?? '')
  if (!header) {
    return null
  }
  const title = /^(?:Task|Department): (.+)$/.exec(lines[1] ?? '')?.[1]
  const asked = nextFence(lines, 1)?.text ?? ''
  return {
    kind: 'approval',
    names: header[2] ? [header[2]] : [],
    text: [title && title !== UNNAMED_TASK ? boldLine(title) : '', header[1] === 'work' && asked ? quotedCode(asked) : asked]
      .filter(Boolean)
      .join('\n\n')
  }
}
