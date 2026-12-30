// RPC creation helper for bot-owned automations via CLI.
import type { AutomationEventTrigger } from '../../shared/automation-event-triggers'
import type { AutomationOnce } from '../../shared/automation-once'
import type {
  Automation,
  AutomationBotTarget
} from '../../shared/automations/automation-definition'
import type { AutomationMergeSuggestion } from '../../shared/automations/automation-duplicates'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import { botEventTriggerRefusal } from '../../shared/bot-event-sources'
import type { Bot } from '../../shared/bot-types'
import { botAutomationSetup } from '../../shared/bots/bot-agent-setup'
import { getOptionalNonNegativeIntegerFlag, getRequiredStringFlag } from '../arguments/flags'
import type { HandlerContext } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import { callerChat } from './automation-caller-chat'
import { getEnabledFlag, getPromptFlag, getTrialFlag } from './automation-handler-flags'
import { automationItemFlag, linkAutomationToItem } from './automation-item-link'
import { getAutomationLimitFlags } from './automation-limit-flags'
import { getPrecheckFlag } from './automation-precheck-flag'
import { getTimezoneFlags } from './automation-timezone-flag'

/** A bot automation names only the bot; the host fills in its folder and agent. */
export async function createBotAutomation(
  client: HandlerContext['client'],
  flags: Map<string, string | boolean>,
  { bot, target }: { bot: Bot; target: AutomationBotTarget },
  schedule: { rrule: string; dtstart: number },
  on: AutomationEventTrigger[] | undefined,
  once?: AutomationOnce
) {
  // Checked here too, since an older host saves the rule and it never fires.
  const refusal = botEventTriggerRefusal(bot, on ?? [])
  if (refusal) {
    throw new RuntimeClientError('invalid_argument', refusal)
  }
  const item = await automationItemFlag(client, flags, bot.id)
  const { reason, ...limitFields } = getAutomationLimitFlags(flags, { allowClear: false })
  const trial = getTrialFlag(flags)
  const runsInDefault = !flags.has('runs-in') || (once && target.runsIn === 'chat' && !target.chat)
  const saved = await client.call<{
    automation?: Automation
    trialRun?: AutomationRun
    mergeSuggestion?: AutomationMergeSuggestion
    pendingApproval?: boolean
    proposal?: { proposalId: string; summary: string }
  }>('automation.create', {
    name: getRequiredStringFlag(flags, 'name'),
    prompt: getPromptFlag(flags),
    precheck: getPrecheckFlag(flags),
    agentId: botAutomationSetup(target, bot).agent,
    bot: target,
    workspaceMode: 'existing',
    ...getTimezoneFlags(flags),
    enabled: getEnabledFlag(flags),
    missedRunGraceMinutes: getOptionalNonNegativeIntegerFlag(flags, 'missed-run-grace-minutes'),
    ...limitFields,
    ...(trial ? { trial: true } : {}),
    ...(reason ? { reason } : {}),
    ...schedule,
    ...(on?.length ? { on } : {}),
    ...(once ? { once } : {}),
    ...callerChat(),
    ...(runsInDefault ? { runsInDefault: true } : {})
  })
  if (item !== undefined && saved.result.automation) {
    await linkAutomationToItem(client, item, saved.result.automation.id)
  }
  return saved
}
