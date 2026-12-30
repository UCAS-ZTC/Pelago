// Helper for skipping missed IM daily briefing slots on Emergency Stop resume without catching up.
import type { ImBridgeChannelId, ImBridgeConfigFile } from '../../shared/im-bridge/im-bridge-schemas'
import {
  computeDailyBriefingSlot,
  subscribedBriefingChannels
} from './im-bridge-briefing-format'

export function markMissedImBriefingSlots(input: {
  config: ImBridgeConfigFile
  now: number
  deliveredDateByChannel: Map<ImBridgeChannelId, string>
  retryStateByChannel: Map<ImBridgeChannelId, unknown>
}): boolean {
  let changed = false
  for (const target of subscribedBriefingChannels(input.config)) {
    const { todayKey, todaySlotMs } = computeDailyBriefingSlot(input.now, target.briefingTime)
    if (
      input.now >= todaySlotMs &&
      input.deliveredDateByChannel.get(target.channel) !== todayKey
    ) {
      input.deliveredDateByChannel.set(target.channel, todayKey)
      input.retryStateByChannel.delete(target.channel)
      changed = true
    }
  }
  return changed
}
