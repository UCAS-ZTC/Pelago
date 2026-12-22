// Native Desktop Scheduled Operating Briefing settings dialog (daily/weekly schedule, mode, catch-up & IM dedup).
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
import { Switch } from '@/components/ui/switch'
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

const WEEKDAYS = [
  { value: '1', key: 'pelago.digest.schedule.mon', fallback: 'Monday' },
  { value: '2', key: 'pelago.digest.schedule.tue', fallback: 'Tuesday' },
  { value: '3', key: 'pelago.digest.schedule.wed', fallback: 'Wednesday' },
  { value: '4', key: 'pelago.digest.schedule.thu', fallback: 'Thursday' },
  { value: '5', key: 'pelago.digest.schedule.fri', fallback: 'Friday' },
  { value: '6', key: 'pelago.digest.schedule.sat', fallback: 'Saturday' },
  { value: '0', key: 'pelago.digest.schedule.sun', fallback: 'Sunday' }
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
          if (!mountedRef.current || targetKeyRef.current !== startedKey) {
            return
          }
          await onSaved()
          if (!mountedRef.current || targetKeyRef.current !== startedKey) {
            return
          }
          toast.success(
            t('pelago.digest.schedule.savedToast', 'Desktop scheduled briefing settings saved.')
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
          <DialogTitle className="flex items-center gap-2">
            <CalendarClock className="size-4 shrink-0 text-primary" aria-hidden />
            <span>{t('pelago.digest.schedule.title', 'Scheduled Desktop Briefings')}</span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.digest.schedule.desc',
              'Automatically generate daily and weekly executive briefing cards on your Home screen—works standalone without configuring Feishu or Telegram.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="scrollbar-sleek min-h-0 flex-1 space-y-3 overflow-y-auto py-1 pr-1">
          <div className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <Label htmlFor="pelago-briefing-daily-switch" variant="control">
                  {t('pelago.digest.schedule.dailyLabel', 'Daily Morning Briefing')}
                </Label>
                <p className="text-2xs text-muted-foreground">
                  {t(
                    'pelago.digest.schedule.dailyHint',
                    'Generates a 24h operating summary card at your chosen local time.'
                  )}
                </p>
              </div>
              <Switch
                id="pelago-briefing-daily-switch"
                data-pelago-briefing-daily-switch=""
                checked={schedule.dailyEnabled}
                disabled={saving || offline}
                onCheckedChange={(checked) =>
                  updateSchedule((prev) => ({ ...prev, dailyEnabled: Boolean(checked) }))
                }
              />
            </div>
            {schedule.dailyEnabled ? (
              <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-2">
                <Label htmlFor="pelago-briefing-daily-time" className="text-xs text-muted-foreground">
                  {t('pelago.digest.schedule.timeLabel', 'Local generation time')}
                </Label>
                <Input
                  id="pelago-briefing-daily-time" data-pelago-briefing-daily-time="" type="time"
                  value={schedule.dailyTime} disabled={saving || offline}
                  onChange={(e) => handleTimeChange('dailyTime', e.target.value)}
                  className="h-8 w-32 font-mono text-xs"
                />
              </div>
            ) : null}
          </div>

          <div className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <Label htmlFor="pelago-briefing-weekly-switch" variant="control">
                  {t('pelago.digest.schedule.weeklyLabel', 'Weekly Operating Review')}
                </Label>
                <p className="text-2xs text-muted-foreground">
                  {t(
                    'pelago.digest.schedule.weeklyHint',
                    'Generates a 7-day progress, blocker, and cost review card once a week.'
                  )}
                </p>
              </div>
              <Switch
                id="pelago-briefing-weekly-switch"
                data-pelago-briefing-weekly-switch=""
                checked={schedule.weeklyEnabled}
                disabled={saving || offline}
                onCheckedChange={(checked) =>
                  updateSchedule((prev) => ({ ...prev, weeklyEnabled: Boolean(checked) }))
                }
              />
            </div>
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
                    aria-label={t('pelago.digest.schedule.weeklyLabel', 'Weekly Operating Review')}
                    className="h-8 w-32 text-xs"
                    data-pelago-briefing-weekly-day=""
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
                  type="time" aria-label={t('pelago.digest.schedule.timeLabel', 'Local generation time')}
                  data-pelago-briefing-weekly-time="" value={schedule.weeklyTime}
                  disabled={saving || offline} onChange={(e) => handleTimeChange('weeklyTime', e.target.value)}
                  className="h-8 w-32 font-mono text-xs"
                />
              </div>
            ) : null}
          </div>

          <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
            <div className="text-xs font-medium text-foreground">
              {t('pelago.digest.modeSectionLabel', 'Briefing Mode (Desktop & IM)')}
            </div>
            <div
              role="group"
              aria-label={t('pelago.digest.modeSectionLabel', 'Briefing Mode (Desktop & IM)')}
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
            >
              <Button
                type="button"
                size="sm"
                variant={mode === 'ai' ? 'default' : 'outline'}
                aria-pressed={mode === 'ai'}
                disabled={saving || offline}
                onClick={() => updateMode('ai')}
                className="h-auto min-w-0 justify-start py-1.5 text-left text-xs whitespace-normal"
              >
                <Sparkles className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{t('pelago.digest.modeAi', 'AI Executive Summary')}</span>
              </Button>
              <Button
                type="button"
                size="sm"
                variant={mode === 'zero_token' ? 'default' : 'outline'}
                aria-pressed={mode === 'zero_token'}
                disabled={saving || offline}
                onClick={() => updateMode('zero_token')}
                className="h-auto min-w-0 justify-start py-1.5 text-left text-xs whitespace-normal"
              >
                <Zap className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">
                  {t('pelago.digest.modeZeroToken', 'Zero-Token Quick Counts')}
                </span>
              </Button>
            </div>
          </div>

          <div className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <Label htmlFor="pelago-briefing-catchup-switch" variant="control">
                  {t('pelago.digest.schedule.catchupLabel', 'Catch up on wake / startup')}
                </Label>
                <p className="text-2xs text-muted-foreground">
                  {t(
                    'pelago.digest.schedule.catchupHint',
                    'If your computer was asleep at the scheduled time, generate the missed briefing automatically once you open Pelago.'
                  )}
                </p>
              </div>
              <Switch
                id="pelago-briefing-catchup-switch"
                data-pelago-briefing-catchup-switch=""
                checked={schedule.catchUpMissed}
                disabled={saving || offline}
                onCheckedChange={(checked) =>
                  updateSchedule((prev) => ({ ...prev, catchUpMissed: Boolean(checked) }))
                }
              />
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-border/60 pt-2">
              <Label htmlFor="pelago-briefing-pin-switch" variant="control">
                {t('pelago.digest.pinGenerated', 'Pin generated digest')}
              </Label>
              <Switch
                id="pelago-briefing-pin-switch"
                checked={schedule.pinGenerated}
                disabled={saving || offline}
                onCheckedChange={(checked) =>
                  updateSchedule((prev) => ({ ...prev, pinGenerated: Boolean(checked) }))
                }
              />
            </div>
          </div>

          <p className="rounded-md border border-border/60 bg-background/70 px-2.5 py-2 text-2xs text-muted-foreground">
            {t(
              'pelago.digest.schedule.imDedupNote',
              'If Feishu or Telegram briefing push is also enabled, it automatically reuses the same generated briefing with zero duplicate model cost.'
            )}
            {lastDaily || lastWeekly ? (
              <span className="mt-1 block text-foreground/80">
                {lastDaily ? t('pelago.digest.schedule.lastDaily', 'Last daily auto-briefing: {{time}}', { time: lastDaily }) : null}
                {lastDaily && lastWeekly ? ' · ' : null}
                {lastWeekly ? t('pelago.digest.schedule.lastWeekly', 'Last weekly auto-review: {{time}}', { time: lastWeekly }) : null}
              </span>
            ) : null}
          </p>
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
