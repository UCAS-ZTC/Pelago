// "Leave it to <name>": the employee's chat opens with the text in its box, codes in place of the secrets. The owner
// reads it over and sends it.
import { workflowContact } from '@/components/pelago-workflows/pelago-workflow-employee-message'
import type { Translate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { dropKeptSecrets, keepSecrets } from '@/lib/kept-secrets/keep-secrets-client'
import { keptSecretMark, keptSecretWord } from '@/lib/kept-secrets/kept-secret-mark'
import type { Bot } from '../../../../../../../shared/bot-types'
import { withKeptCodes, type PastedTool } from './pasted-tool'

/** The chief's assistant while at work, else anybody who is. */
export function employeeForTools(bots: readonly Bot[]): Bot | null {
  return workflowContact(bots, null)
}

/** Opens the chat of the employee, with a hint of what to send there. */
export async function tellEmployee(bot: Bot, t: Translate): Promise<boolean> {
  return openBotHomeTab(bot, {
    hint: t(
      'pelago.companyTool.tellHint',
      'Paste the login or key you were given, and say: register it as a tool of the company'
    )
  }).catch(() => false)
}

export async function handToEmployee(bot: Bot, pasted: PastedTool, t: Translate): Promise<boolean> {
  const secrets = [...pasted.secrets.values()]
  const refs = await keepSecrets(secrets, pasted.hosts)
  const text = withKeptCodes(pasted.textWithCodes, pasted.secrets, refs, (ref, { kind }) =>
    keptSecretMark(keptSecretWord(kind, t), ref)
  )
  const preface = t(
    'pelago.companyTool.handOver.preface',
    'Please register this as a tool of the company, so that everybody can use it. Try it once and tell me what came of it:'
  )
  const opened = await openBotHomeTab(bot, { draft: `${preface}\n\n${text.trim()}` }).catch(() => false)
  if (!opened) {
    dropKeptSecrets([...refs.values()])
  }
  return opened
}
