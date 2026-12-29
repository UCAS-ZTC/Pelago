// The chat apps the daily and weekly briefing can also go to, and turning that on or off.
import type { Translate } from '@/i18n/use-translate'
import {
  fetchImBridgeSnapshot,
  updateFeishuImChannel,
  updateTelegramImChannel
} from '@/components/pelago-im-bridge/pelago-im-bridge-client'
import {
  DEFAULT_IM_BRIEFING_TIME,
  IM_BRIDGE_CHANNELS,
  type ImBridgeChannelId,
  type ImBridgeSnapshot
} from '../../../../shared/im-bridge/im-bridge-schemas'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

export type BriefingChannel = {
  id: ImBridgeChannelId
  /** It gets the briefings. */
  on: boolean
  /** Its own time, used while the daily briefing on Home is off. */
  time: string
}

export function briefingChannelName(id: ImBridgeChannelId, t: Translate): string {
  return id === 'feishu'
    ? t('pelago.events.flow.notifyImFeishu', 'Feishu')
    : t('pelago.events.flow.notifyImTelegram', 'Telegram')
}

/** Only apps that are turned on and linked to the owner: nothing can be sent to the others. */
export function briefingChannels(
  snapshot: Pick<ImBridgeSnapshot, ImBridgeChannelId>
): BriefingChannel[] {
  return IM_BRIDGE_CHANNELS.flatMap((id) => {
    const channel = snapshot[id]
    return channel.enabled && channel.pairedOwner
      ? [
          {
            id,
            on: channel.pushSubscriptions.briefingDigests,
            time: channel.briefingTime ?? DEFAULT_IM_BRIEFING_TIME
          }
        ]
      : []
  })
}

/** Null when they cannot be read here: a paired browser, or an older computer. */
export function readBriefingChannels(
  target: RuntimeClientTarget
): Promise<BriefingChannel[] | null> {
  return fetchImBridgeSnapshot(target).then(briefingChannels, () => null)
}

export async function saveBriefingChannel(
  target: RuntimeClientTarget,
  channel: BriefingChannel
): Promise<void> {
  const change = {
    briefingTime: channel.time,
    pushSubscriptions: { briefingDigests: channel.on }
  }
  await (channel.id === 'feishu'
    ? updateFeishuImChannel(change, target)
    : updateTelegramImChannel(change, target))
}
