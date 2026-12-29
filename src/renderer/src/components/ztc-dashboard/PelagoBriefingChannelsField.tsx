// "Also send to" in the briefing settings: the chat apps linked to the owner.
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { formatAutomationScheduleTime } from '../../../../shared/automations/scheduling/automation-schedules'
import { parseBriefingTime } from '../../../../shared/ztc-bots/pelago-operating-digest-schedule'
import { briefingChannelName, type BriefingChannel } from './pelago-briefing-channels'

export function PelagoBriefingChannelsField({
  channels,
  withHome,
  disabled,
  onChange,
  onLeave
}: {
  channels: readonly BriefingChannel[]
  /** The daily briefing on Home is on, so the apps get that one at the same time. */
  withHome: boolean
  disabled: boolean
  onChange: (channels: BriefingChannel[]) => void
  onLeave: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const connect = (): void => {
    onLeave()
    useAppStore.getState().openZtcDashboardPage('integrations', { integrationsTab: 'im-bridge' })
  }
  return (
    <div className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3">
      <div className="text-xs font-medium text-foreground">
        {t('pelago.digest.schedule.alsoTo', 'Also send to')}
      </div>
      {channels.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-2xs text-muted-foreground">
            {t(
              'pelago.digest.schedule.noChannels',
              'Connect Feishu or Telegram to get the briefing on your phone.'
            )}
          </p>
          <Button type="button" size="xs" variant="outline" disabled={disabled} onClick={connect}>
            {t('pelago.digest.schedule.connectChannel', 'Connect')}
          </Button>
        </div>
      ) : (
        channels.map((channel) => {
          const { hour, minute } = parseBriefingTime(channel.time)
          const id = `pelago-briefing-channel-${channel.id}`
          return (
            <div key={channel.id} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <Label htmlFor={id} variant="control">
                  {briefingChannelName(channel.id, t)}
                </Label>
                {channel.on ? (
                  <p className="text-2xs text-muted-foreground">
                    {withHome
                      ? t('pelago.digest.schedule.channelWithHome', 'Sent when the one on Home is ready.')
                      : t('pelago.digest.schedule.channelAlone', 'Sent every day at {{time}}.', {
                          time: formatAutomationScheduleTime(hour, minute)
                        })}
                  </p>
                ) : null}
              </div>
              <Switch
                id={id}
                checked={channel.on}
                disabled={disabled}
                onCheckedChange={(on) =>
                  onChange(
                    channels.map((entry) => (entry.id === channel.id ? { ...entry, on } : entry))
                  )
                }
              />
            </div>
          )
        })
      )}
    </div>
  )
}
