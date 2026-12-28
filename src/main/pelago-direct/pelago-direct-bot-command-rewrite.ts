// A `pelago bot ...` command an employee may run freely, refused only for how its text is written. The owner
// cannot judge that, so the model is told how to write it. The command is never run in its repaired form.
import { isSafeSingleGovernedBotCommand } from './pelago-direct-bot-report-command'

function withoutUnsafeText(command: string): string {
  return command
    .replace(/\\{2,}/g, '/')
    .replace(/\\(?=["'])/g, '')
    .replace(/[\r\n\t\u00a0]+/g, ' ')
    .replace(/[&|<>^!$%\x60\u2018-\u201f\u2032\u2033]/g, '')
}

export function isRewritableBotCommand(command: string): boolean {
  return (
    !isSafeSingleGovernedBotCommand(command) &&
    isSafeSingleGovernedBotCommand(withoutUnsafeText(command))
  )
}

export const BOT_COMMAND_REWRITE_REASON =
  'Nothing was run. This command needs no owner approval, but its text has characters that are not allowed. Write it on one line, use / in file paths, and leave out & | < > ^ ! $ %, backticks, curly quotes and escaped quotes. Then run it again.'
