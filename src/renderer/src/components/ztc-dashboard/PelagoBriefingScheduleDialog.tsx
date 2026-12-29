// The one place to set the daily and weekly briefing: when, how it is written, and which chat apps get it too.
import { useEffect, useRef, useState } from 'react'
import { CalendarClock, Loader2, Sparkles, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { getIntlLocale } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  normalizeOperatingDigestSchedule,
  type PelagoDesktopBriefingStatusResponse
} from '../../../../shared/ztc-bots/pelago-operating-digest-schedule'
import type {
  PelagoOperatingDigestMode,
  PelagoOperatingDigestSchedule
} from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import {
  fetchPelagoDesktopBriefingStatus,
  savePelagoGovernanceSettings,
  type PelagoOrgRpcTarget
} from '../pelago-org/pelago-org-client'
import { PelagoBriefingChannelsField } from './PelagoBriefingChannelsField'
import { PelagoBriefingSwitchRow } from './PelagoBriefingSwitchRow'
import {
  readBriefingChannels,
  saveBriefingChannel,
  type BriefingChannel
} from './pelago-briefing-channels'

const WEEKDAYS = [
  { value: '1', key: 'pelago.digest.schedule.mon', fallback: 'Monday' },
  { value: '2', key: 'pelago.digest.schedule.tue', fallback: 'Tuesday' },
  { value: '3', key: 'pelago.digest.schedule.wed', fallback: 'Wednesday' },
  { value: '4', key: 'pelago.digest.schedule.thu', fallback: 'Thursday' },
  { value: '5', key: 'pelago.digest.schedule.fri', fallback: 'Friday' },
  { value: '6', key: 'pelago.digest.schedule.sat', fallback: 'Saturday' },
  { value: '0', key: 'pelago.digest.schedule.sun', fallback: 'Sunday' }
] as const

const MODES = [
  { value: 'ai', icon: Sparkles, key: 'pelago.digest.modeAi', fallback: 'Summary by AI' },
  { value: 'zero_token', icon: Zap, key: 'pelago.digest.modeZeroToken', fallback: 'Counts only (no AI)' }
] as const

const TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/

function targetIdentity(target: PelagoOrgRpcTarget): string {
  return target.kind === 'environment' ? `env:${target.environmentId}` : 'local'
}

export function PelagoBriefingScheduleDialog({
  open,
  target,
  initialMode,
  initialSchedule,
  offline,
  onClose,
  onSaved
}: {
  open: boolean
  target: PelagoOrgRpcTarget
  initialMode: PelagoOperatingDigestMode
  initialSchedule?: PelagoOperatingDigestSchedule
  offline: boolean
  onClose: () => void
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [mode, setMode] = useState<PelagoOperatingDigestMode>(initialMode)
  const [schedule, setSchedule] = useState<PelagoOperatingDigestSchedule>(() =>
    normalizeOperatingDigestSchedule(initialSchedule)
  )
  const [status, setStatus] = useState<PelagoDesktopBriefingStatusResponse | null>(null)
  /** As saved, and as shown; null while unread or not readable from this window. */
  const [savedChannels, setSavedChannels] = useState<BriefingChannel[] | null>(null)
  const [channels, setChannels] = useState<BriefingChannel[] | null>(null)
  const [saving, setSaving] = useState(false)
  const mountedRef = useRef(true)
  const dirtyRef = useRef(false)
  const targetKey = targetIdentity(target)
  const targetKeyRef = useRef(targetKey)
  const latestInitRef = useRef({ initialMode, initialSchedule })
  latestInitRef.current = { initialMode, initialSchedule }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Only hydrate & fetch on dialog open or host switch so background org refreshes NEVER wipe unsaved edits.
  useEffect(() => {
    targetKeyRef.current = targetKey
    if (!open) {
      dirtyRef.current = false
      return
    }
    dirtyRef.current = false
    setStatus(null)
    setMode(latestInitRef.current.initialMode)
    setSchedule(normalizeOperatingDigestSchedule(latestInitRef.current.initialSchedule))
    let cancelled = false
    void fetchPelagoDesktopBriefingStatus(target)
      .then((res) => {
        if (cancelled || !mountedRef.current || targetKeyRef.current !== targetKey) {
          return
        }
        setStatus(res)
        if (!dirtyRef.current) {
          setMode(res.mode)
          setSchedule(normalizeOperatingDigestSchedule(res.schedule))
        }
      })
      .catch(() => undefined)
    setSavedChannels(null)
    setChannels(null)
    void readBriefingChannels(target).then((read) => {
      if (!cancelled && mountedRef.current && targetKeyRef.current === targetKey) {
        setSavedChannels(read)
        setChannels(read)
      }
    })
    return () => {
      cancelled = true
    }
  }, [open, target, targetKey])

  const updateMode = (next: PelagoOperatingDigestMode) => {
    dirtyRef.current = true
    setMode(next)
  }

  const updateSchedule = (
    updater: (prev: PelagoOperatingDigestSchedule) => PelagoOperatingDigestSchedule
  ) => {
    dirtyRef.current = true
    setSchedule(updater)
  }

  const handleSave = async () => {
    if (saving || offline) {
      return
    }
    const startedKey = targetKeyRef.current
    const cleanSchedule = normalizeOperatingDigestSchedule(schedule)
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          await savePelagoGovernanceSettings(
            { operatingDigestMode: mode, operatingDigestSchedule: cleanSchedule },
            target
          )
          for (const channel of channels ?? []) {
            // One briefing, one time: an app that gets it follows the time set here.
            const time = cleanSchedule.dailyEnabled ? cleanSchedule.dailyTime : channel.time
            const before = savedChannels?.find((entry) => entry.id === channel.id)
            if (before?.on !== channel.on || (channel.on && before.time !== time)) {
              await saveBriefingChannel(target, { ...channel, time })
            }
          }
          if (!mountedRef.current || targetKeyRef.current !== startedKey) {
            return
          }
          await onSaved()
          if (!mountedRef.current || targetKeyRef.current !== startedKey) {
            return
          }
          toast.success(
            t('pelago.digest.schedule.savedToast', 'Briefing settings saved.')
          )
          onClose()
        } catch (err) {
          if (mountedRef.current && targetKeyRef.current === startedKey) {
            toast.error(
              err instanceof Error
                ? err.message
                : t('pelago.digest.schedule.saveFailed', 'Failed to save scheduled briefing settings.')
            )
          }
        }
      },
      () => {
        if (mountedRef.current) {
          setSaving(false)
        }
      }
    )
  }

  const intlLocale = getIntlLocale()
  const formatTimeLabel = (ts: number) =>
    ts > 0 ? new Date(ts).toLocaleString(intlLocale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : null

  const lastDaily = formatTimeLabel(status?.state.lastDailyRunAt ?? 0)
  const lastWeekly = formatTimeLabel(status?.state.lastWeeklyRunAt ?? 0)
  const handleTimeChange = (field: 'dailyTime' | 'weeklyTime', raw: string) => {
    const v = raw.trim().slice(0, 5)
    if (TIME_HHMM_RE.test(v)) { updateSchedule((prev) => ({ ...prev, [field]: v })) }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent
        size="form"
        busy={saving}
        data-pelago-briefing-schedule-dialog=""
        className="flex max-h-[calc(100dvh-3rem)] flex-col overflow-hidden"
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>
            <span className="flex items-center gap-2">
              <CalendarClock className="size-4 shrink-0 text-primary" aria-hidden />
              <span>{t('pelago.digest.schedule.title', 'Daily and weekly briefing')}</span>
            </span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.digest.schedule.desc',
              'At the time you choose, Pelago sums up what your employees did and puts it on Home.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="scrollbar-sleek min-h-0 flex-1 space-y-3 overflow-y-auto py-1 pr-1">
          <div className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3">
            <PelagoBriefingSwitchRow
              id="pelago-briefing-daily-switch"
              label={t('pelago.digest.schedule.dailyLabel', 'Daily briefing')}
              hint={t(
                'pelago.digest.schedule.dailyHint',
                'The past 24 hours: what was done, what is stuck and what needs you.'
              )}
              checked={schedule.dailyEnabled}
              disabled={saving || offline}
              onChange={(dailyEnabled) => updateSchedule((prev) => ({ ...prev, dailyEnabled }))}
            />
            {schedule.dailyEnabled ? (
              <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-2">
                <Label htmlFor="pelago-briefing-daily-time" variant="dialog-muted">
                  {t('pelago.digest.schedule.timeLabel', 'Time')}
                </Label>
                <Input
                  id="pelago-briefing-daily-time"
                  data-pelago-briefing-daily-time=""
                  type="time"
                  variant="code"
                  density="compact"
                  value={schedule.dailyTime}
                  disabled={saving || offline}
                  onChange={(e) => handleTimeChange('dailyTime', e.target.value)}
                  className="w-32"
                />
              </div>
            ) : null}
          </div>

          <div className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3">
            <PelagoBriefingSwitchRow
              id="pelago-briefing-weekly-switch"
              label={t('pelago.digest.schedule.weeklyLabel', 'Weekly briefing')}
              hint={t(
                'pelago.digest.schedule.weeklyHint',
                'The past 7 days: what was finished, what needs you and what the models cost.'
              )}
              checked={schedule.weeklyEnabled}
              disabled={saving || offline}
              onChange={(weeklyEnabled) => updateSchedule((prev) => ({ ...prev, weeklyEnabled }))}
            />
            {schedule.weeklyEnabled ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2">
                <Select
                  value={String(schedule.weeklyDay)}
                  disabled={saving || offline}
                  onValueChange={(v) =>
                    updateSchedule((prev) => ({ ...prev, weeklyDay: Number.parseInt(v, 10) || 0 }))
                  }
                >
                  <SelectTrigger
                    size="sm"
                    density="compact"
                    className="w-32"
                    data-pelago-briefing-weekly-day=""
                    aria-label={t('pelago.digest.schedule.weeklyLabel', 'Weekly briefing')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WEEKDAYS.map((day) => (
                      <SelectItem key={day.value} value={day.value}>
                        {t(day.key, day.fallback)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="time"
                  variant="code"
                  density="compact"
                  className="w-32"
                  aria-label={t('pelago.digest.schedule.timeLabel', 'Time')}
                  data-pelago-briefing-weekly-time=""
                  value={schedule.weeklyTime}
                  disabled={saving || offline}
                  onChange={(e) => handleTimeChange('weeklyTime', e.target.value)}
                />
              </div>
            ) : null}
          </div>

          {channels ? (
            <PelagoBriefingChannelsField
              channels={channels}
              withHome={schedule.dailyEnabled}
              disabled={saving || offline}
              onChange={setChannels}
              onLeave={onClose}
            />
          ) : null}

          <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
            <div className="text-xs font-medium text-foreground">
              {t('pelago.digest.modeSectionLabel', 'How it is written')}
            </div>
            <div
              role="group"
              aria-label={t('pelago.digest.modeSectionLabel', 'How it is written')}
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
            >
              {MODES.map(({ value, icon: Icon, key, fallback }) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant={mode === value ? 'default' : 'outline'}
                  aria-pressed={mode === value}
                  disabled={saving || offline}
                  onClick={() => updateMode(value)}
                  className="min-w-0 justify-start"
                >
                  <Icon className="size-3.5 shrink-0" aria-hidden />
                  <span className="truncate">{t(key, fallback)}</span>
                </Button>
              ))}
            </div>
          </div>

          <div className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3">
            <PelagoBriefingSwitchRow
              id="pelago-briefing-catchup-switch"
              label={t('pelago.digest.schedule.catchupLabel', 'Make up for a missed briefing')}
              hint={t(
                'pelago.digest.schedule.catchupHint',
                'If the computer was off or asleep at that time, the briefing is made the next time you open Pelago.'
              )}
              checked={schedule.catchUpMissed}
              disabled={saving || offline}
              onChange={(catchUpMissed) => updateSchedule((prev) => ({ ...prev, catchUpMissed }))}
            />
            <div className="border-t border-border/60 pt-2">
              <PelagoBriefingSwitchRow
                id="pelago-briefing-pin-switch"
                label={t('pelago.digest.pinGenerated', 'Keep it at the top of Home')}
                checked={schedule.pinGenerated}
                disabled={saving || offline}
                onChange={(pinGenerated) => updateSchedule((prev) => ({ ...prev, pinGenerated }))}
              />
            </div>
          </div>

          {lastDaily || lastWeekly ? (
            <p className="px-1 text-2xs text-muted-foreground">
              {lastDaily
                ? t('pelago.digest.schedule.lastDaily', 'Last daily briefing: {{time}}', { time: lastDaily })
                : null}
              {lastDaily && lastWeekly ? ' · ' : null}
              {lastWeekly
                ? t('pelago.digest.schedule.lastWeekly', 'Last weekly briefing: {{time}}', { time: lastWeekly })
                : null}
            </p>
          ) : null}
        </div>

        <DialogFooter className="shrink-0">
          <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={onClose}>
            {t('pelago.common.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            data-pelago-briefing-schedule-save=""
            disabled={saving || offline}
            onClick={() => void handleSave()}
          >
            {saving ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : null}
            <span>{t('pelago.common.save', 'Save')}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
