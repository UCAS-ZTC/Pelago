// What an employee types into a running program: which text may go through unseen, and its place in the record.
import type { EmployeeTypedInput } from './employee-action'
import type { EmployeeActionDeskPorts } from './employee-action-desk'

/** The program asks for a password: what follows is one. */
const ASKS_FOR_PASSWORD_RE =
  /(?:password|passphrase|passcode|\bpin\b|\btoken\b|\bsecret\b|\u5bc6\u7801|\u5bc6\u78bc|\u53e3\u4ee4)[^\r\n]{0,80}[:\uff1a]\s*$/i
export const PASSWORD_LEFT_OUT = '(a password, left out)'

export const asksForPassword = (shown: string): boolean => ASKS_FOR_PASSWORD_RE.test(shown)

/** An answer to "proceed? y/n", a number from a list, or the word that ends a program: no order of any kind. */
const PLAIN_ANSWER_RE =
  /^(?:[ynaqrhouc?]|\d{1,4}|yes|no|all|ok|skip|cancel|continue|retry|default|quit(?:\(\))?|exit(?:\(\))?|\.(?:exit|quit)|\\q|rs|\u662f|\u5426|\u597d|\u7ee7\u7eed|\u7e7c\u7e8c|\u53d6\u6d88|\u9000\u51fa)$/i
/** Arrow keys, and the keys that stop a program or end its input. */
// oxlint-disable-next-line no-control-regex -- matching these keys is the point.
const KEYS_RE = new RegExp('\\u001b(?:\\[|O)[A-D]|[\\u0003\\u0004\\u001a\\u001b]', 'g')

export const withoutKeys = (text: string): string => text.replace(KEYS_RE, '\n')

export function isPlainAnswer(text: string): boolean {
  return withoutKeys(text)
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .every((line) => line === '' || PLAIN_ANSWER_RE.test(line))
}

export const TYPED_TEXT_REFUSAL =
  'Nothing was typed. Only short answers may be typed into a running program (y, n, a number, Enter, q, exit), because ' +
  'nobody could check anything else. Give the rest when you start the program: as arguments, or in a script file that ' +
  'you run. For a password or a sign-in, ask the owner.'

export async function recordTyped(
  ports: EmployeeActionDeskPorts,
  { sessionId, folder, program, text }: EmployeeTypedInput
): Promise<void> {
  const employee = ports.employeeOf(sessionId)
  if (!employee) {
    return
  }
  const ctx = await ports.context(employee, {
    sessionId,
    folder,
    permission: 'ask',
    signal: new AbortController().signal
  })
  await ctx.pelagoDirectCollab?.executionGovernance?.recordIrreversibleAudit({
    sessionId,
    botId: employee.bot.id,
    action: 'exec.shell',
    targetId: text.slice(0, 120),
    summary: `Typed into a running program (${program.slice(0, 60)}): ${text.slice(0, 96)}`,
    details: { command: text, typedInto: program, isError: false },
    extraSecrets: ctx.secrets
  })
}
