// Turning a row of the Automations page on or off, in the place that owns it.
import { savePelagoGovernanceSettings } from '@/components/pelago-org/pelago-org-client'
import { togglePelagoPipeline } from '@/components/pelago-pipelines/pelago-pipelines-client'
import {
  saveBriefingChannel,
  type BriefingChannel
} from '@/components/ztc-dashboard/pelago-briefing-channels'
import { toggleZtcEventRule } from '@/components/ztc-events/ztc-events-client'
import { ownBotHost } from '@/lib/bot-hosts'
import type { PelagoOperatingDigestSchedule } from '../../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { AutomaticWorkRow } from './automatic-work-rows'

export type BriefingSettings = {
  schedule: PelagoOperatingDigestSchedule
  channels: readonly BriefingChannel[]
}

async function saveBriefing(next: BriefingSettings, before: BriefingSettings): Promise<void> {
  const { target } = ownBotHost()
  await savePelagoGovernanceSettings({ operatingDigestSchedule: next.schedule }, target)
  for (const channel of next.channels) {
    if (before.channels.find((entry) => entry.id === channel.id)?.on !== channel.on) {
      await saveBriefingChannel(target, channel)
    }
  }
}

/** Off means no daily briefing anywhere, so the chat apps stop too; on brings back the one on Home. */
export function switchedBriefing(
  id: string,
  on: boolean,
  { schedule, channels }: BriefingSettings
): BriefingSettings {
  return id === 'weekly'
    ? { schedule: { ...schedule, weeklyEnabled: on }, channels }
    : {
        schedule: { ...schedule, dailyEnabled: on },
        channels: on ? channels : channels.map((channel) => ({ ...channel, on: false }))
      }
}

/** Returns how to put it back, when turning the row on again would not do that. */
export async function switchAutomaticWork(
  row: Pick<AutomaticWorkRow, 'id' | 'kind'>,
  on: boolean,
  briefing: BriefingSettings | null
): Promise<(() => Promise<void>) | null> {
  const { target } = ownBotHost()
  if (row.kind === 'workflow') {
    await togglePelagoPipeline(row.id, on, target)
    return null
  }
  if (row.kind === 'rule') {
    await toggleZtcEventRule({ id: row.id, enabled: on, resetCircuitBreaker: true }, target)
    return null
  }
  if (!briefing) {
    return null
  }
  const next = switchedBriefing(row.id, on, briefing)
  await saveBriefing(next, briefing)
  return !on && briefing.channels.some((channel) => channel.on) && row.id === 'daily'
    ? () => saveBriefing(briefing, next)
    : null
}
