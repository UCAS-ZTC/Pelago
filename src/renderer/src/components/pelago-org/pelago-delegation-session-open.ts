// Opens a delegation assignee's specific structured session tab (falling back to the bot's Home chat).
import { toast } from 'sonner'
import { openBotChatTab } from '@/components/bots/bot-session-open'
import type { Translate } from '@/i18n/use-translate'
import { openBotHomeTab, readHostBots, refreshBotHost } from '@/lib/bot-catalog'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

export async function openDelegationAssigneeSession(params: {
  delegation: Pick<PelagoDelegationRecord, 'assigneeBotId' | 'assigneeSessionId'>
  assigneeName: string
  target: PelagoOrgRpcTarget
  t: Translate
}): Promise<boolean> {
  const { delegation, assigneeName, target, t } = params
  const hostId = getRuntimeTargetHostId(target)
  const findBot = () => readHostBots(hostId).find((entry) => entry.id === delegation.assigneeBotId)
  let bot = findBot()
  if (!bot) {
    await refreshBotHost(hostId).catch(() => undefined)
    bot = findBot()
  }
  if (!bot) {
    toast.error(
      t('pelago.org.delegation.botUnavailable', 'Could not locate {{name}} on this host.', {
        name: assigneeName
      })
    )
    return false
  }
  const opened = delegation.assigneeSessionId
    ? (await openBotChatTab(bot, delegation.assigneeSessionId).catch(() => false)) ||
      (await openBotHomeTab(bot).catch(() => false))
    : await openBotHomeTab(bot).catch(() => false)
  if (!opened) {
    toast.error(
      t('ztc.home.askChief.openChatFailed', 'Could not open {{name}}’s chat right now.', {
        name: assigneeName
      })
    )
  }
  return opened
}
