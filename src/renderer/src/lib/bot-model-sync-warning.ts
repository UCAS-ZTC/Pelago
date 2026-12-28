import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { isBotModelSyncWarning, type BotModelSyncWarning } from '../../../shared/bots/bot-model-sync'
import { readHostBots } from './bot-catalog-snapshot'
import { callBotRpc, type BotRef } from './bot-hosts'

/** The app shows three notices at a time, so more choices than that go into one. */
const MAX_SEPARATE_NOTICES = 3
const MAX_NAMED_ROOMS = 8

export function showModelSyncWarning(bot: BotRef, warning: BotModelSyncWarning): void {
  if (!isBotModelSyncWarning(warning)) {
    return
  }
  const name = readHostBots(bot.hostId).find((entry) => entry.id === bot.id)?.name ??
    translate('pelago.direct.modelSyncEmployee', 'this employee')
  const targets = warning.targets ?? []
  const choices =
    targets.length > 0 && targets.length <= MAX_SEPARATE_NOTICES ? targets : [undefined]
  for (const choice of choices) {
    const description = choice
      ? choice.room
        ? translate('pelago.direct.modelSyncRoom', '{{room}} did not switch.', { room: choice.room })
        : translate('pelago.direct.modelSyncHome', 'The main chat did not switch.')
      : describeFailures(warning)
    const retryId = choice?.retryId ?? warning.retryId
    toast.warning(
      translate('pelago.direct.modelSyncSaved', 'Model settings saved for {{name}}', { name }),
      {
        // The owner can receive the same report via the local notice and the RPC response.
        id: retryId,
        duration: 20000,
        description,
        action: {
          label: translate('pelago.direct.modelSyncRetry', 'Retry failed sessions'),
          onClick: () => void retry(bot, retryId)
        }
      }
    )
  }
}

function describeFailures(warning: BotModelSyncWarning): string {
  const rooms = (warning.targets ?? []).flatMap((target) => target.room ?? [])
  const more = rooms.length - MAX_NAMED_ROOMS
  const named = rooms.slice(0, MAX_NAMED_ROOMS).join(', ') + (more > 0 ? ` (+${more})` : '')
  return [
    warning.homeFailed && translate('pelago.direct.modelSyncHome', 'The main chat did not switch.'),
    warning.lookupFailed && translate('pelago.direct.modelSyncLookup', 'Group chats could not be checked.'),
    rooms.length > 0
      ? translate('pelago.direct.modelSyncRoom', '{{room}} did not switch.', { room: named })
      : warning.groupFailures > 0 && translate(
          'pelago.direct.modelSyncGroups',
          'Group sessions that did not switch: {{count}}.',
          { count: warning.groupFailures }
        )
  ].filter(Boolean).join(' ')
}

async function retry(bot: BotRef, retryModelSyncId: string): Promise<void> {
  try {
    const result = await callBotRpc<{ retried?: boolean; modelSyncWarning?: BotModelSyncWarning }>(
      bot, 'bots.update', { botId: bot.id, updates: {}, retryModelSyncId }
    )
    if (!result.retried) {
      throw new Error('Retry unavailable')
    }
    if (result.modelSyncWarning) {
      showModelSyncWarning(bot, result.modelSyncWarning)
    } else {
      toast.success(translate('pelago.direct.modelSyncDone', 'Model sync retry completed.'))
    }
  } catch {
    toast.error(translate('pelago.direct.modelSyncExpired', 'Could not retry. Check the latest model settings.'))
  }
}
