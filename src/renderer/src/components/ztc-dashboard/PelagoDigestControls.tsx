// Compact header dropdown for generating morning/weekly digests and explicit footer actions on digest cards.
import { useState } from 'react'
import {
  CalendarClock,
  ChevronDown,
  Crown,
  FileBarChart2,
  Loader2,
  RefreshCw,
  Sparkles,
  Zap
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { usePelagoOrgTerminology } from '@/components/pelago-org/pelago-org-display'
import type { PelagoDigestPeriod } from '../../../../shared/ztc-bots/pelago-operating-digest'
import { orgRoleInSentence } from '../../../../shared/ztc-bots/pelago-org-term-words'
import type { PelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import type {
  PelagoOperatingDigestMode,
  PelagoOperatingDigestSchedule
} from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'

export function PelagoBriefingDigestMenu({
  busy,
  offline,
  digestMode = 'ai',
  digestSchedule,
  savingMode = false,
  onSetDigestMode,
  onOpenSchedule,
  onGenerate
}: {
  busy: boolean
  offline: boolean
  digestMode?: PelagoOperatingDigestMode
  digestSchedule?: PelagoOperatingDigestSchedule
  savingMode?: boolean
  onSetDigestMode?: (mode: PelagoOperatingDigestMode) => void
  onOpenSchedule?: () => void
  onGenerate: (
    period: PelagoDigestPeriod,
    pin: boolean,
    explicitPin?: boolean,
    modeOverride?: PelagoOperatingDigestMode
  ) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [pinOnGenerate, setPinOnGenerate] = useState(true)
  const [pinTouched, setPinTouched] = useState(false)
  const scheduleBadge = digestSchedule?.dailyEnabled
    ? digestSchedule.dailyTime
    : digestSchedule?.weeklyEnabled
      ? t('pelago.digest.schedule.weeklyShort', 'Weekly')
      : null

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy || offline}
          data-pelago-digest-menu-trigger=""
        >
          {busy ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : digestMode === 'ai' ? (
            <Sparkles className="size-3.5 text-primary" aria-hidden />
          ) : (
            <FileBarChart2 className="size-3.5" aria-hidden />
          )}
          <span>{t('pelago.digest.generateMenu', 'Briefing')}</span>
          {scheduleBadge ? (
            <span
              data-pelago-digest-schedule-pill=""
              className="rounded bg-primary/12 px-1 py-0.5 font-mono text-3xs font-medium text-primary"
            >
              {scheduleBadge}
            </span>
          ) : null}
          <ChevronDown className="size-3 opacity-65" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="w-60">
        <DropdownMenuLabel>
          {digestMode === 'ai'
            ? t('pelago.digest.menuHeadingAi', 'Briefing with a summary by AI')
            : t('pelago.digest.menuHeading', 'Counts only (no AI)')}
        </DropdownMenuLabel>
        <DropdownMenuItem
          disabled={busy || offline}
          data-pelago-digest-generate="daily"
          onSelect={() => onGenerate('daily', pinOnGenerate, pinTouched, digestMode)}
        >
          <span>{t('pelago.digest.generateDaily', 'Daily briefing (last 24 hours)')}</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={busy || offline}
          data-pelago-digest-generate="weekly"
          onSelect={() => onGenerate('weekly', pinOnGenerate, pinTouched, digestMode)}
        >
          <span>{t('pelago.digest.generateWeekly', 'Weekly briefing (last 7 days)')}</span>
        </DropdownMenuItem>
        {onSetDigestMode ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>
              {t('pelago.digest.modeSectionLabel', 'How it is written')}
            </DropdownMenuLabel>
            <DropdownMenuRadioGroup
              value={digestMode}
              onValueChange={(next) => {
                if (next === 'ai' || next === 'zero_token') {
                  onSetDigestMode(next)
                }
              }}
            >
              <DropdownMenuRadioItem
                value="ai"
                indicator="check"
                disabled={savingMode || offline}
                data-pelago-digest-mode="ai"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles className="size-3 text-primary" aria-hidden />
                  <span>{t('pelago.digest.modeAi', 'Summary by AI')}</span>
                </span>
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem
                value="zero_token"
                indicator="check"
                disabled={savingMode || offline}
                data-pelago-digest-mode="zero_token"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Zap className="size-3 text-muted-foreground" aria-hidden />
                  <span>{t('pelago.digest.modeZeroToken', 'Counts only (no AI)')}</span>
                </span>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </>
        ) : null}
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={pinOnGenerate}
          onCheckedChange={(checked) => {
            setPinOnGenerate(Boolean(checked))
            setPinTouched(true)
          }}
        >
          <span>{t('pelago.digest.pinGenerated', 'Keep it at the top of Home')}</span>
        </DropdownMenuCheckboxItem>
        {onOpenSchedule ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              disabled={offline}
              data-pelago-digest-open-schedule=""
              onSelect={onOpenSchedule}
            >
              <CalendarClock className="size-3.5 text-primary" aria-hidden />
              <span>{t('pelago.digest.schedule.menuItem', 'Scheduled briefings…')}</span>
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function PelagoDigestCardFooter({
  period,
  busy,
  hasChief,
  chiefPaused = false,
  chiefName,
  hostId,
  rawTerminology,
  offline,
  cardMode,
  onRegenerate,
  onRegenerateWithMode,
  onAskChief,
  onScheduleRoutine
}: {
  period: PelagoDigestPeriod
  busy: boolean
  hasChief: boolean
  chiefPaused?: boolean
  chiefName?: string | null
  hostId?: string
  rawTerminology?: PelagoOrgTerminology | null
  offline: boolean
  cardMode?: PelagoOperatingDigestMode
  onRegenerate: () => void
  onRegenerateWithMode?: (mode: PelagoOperatingDigestMode) => void
  onAskChief: () => void
  onScheduleRoutine: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const terms = usePelagoOrgTerminology(rawTerminology, hostId)
  const chiefInSentence = orgRoleInSentence(terms.chiefLabel, chiefName, intlLocale)
  const scheduleLabel =
    period === 'daily'
      ? t('pelago.digest.scheduleDaily', 'Make one every day')
      : t('pelago.digest.scheduleWeekly', 'Make one every week')
  const askChiefDisabled = !hasChief || chiefPaused || busy || offline
  const askChiefTitle = !hasChief
    ? t('pelago.digest.askChiefNoChief', 'There is no {{label}} yet. Appoint one first.', {
        label: terms.chiefLabel
      })
    : chiefPaused
      ? t(
          'pelago.digest.askChiefPaused',
          '{{name}} is paused. Resume {{label}} first.',
          { name: chiefName ?? terms.chiefLabel, label: chiefInSentence }
        )
      : t('pelago.digest.askChiefHint', 'Opens the chat with {{label}} and fills in this briefing. You send it yourself.', {
          label: chiefInSentence
        })
  const alternateMode: PelagoOperatingDigestMode = cardMode === 'ai' ? 'zero_token' : 'ai'

  return (
    <div
      data-pelago-digest-footer={period}
      className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2.5"
    >
      {cardMode ? (
        <Badge variant={cardMode === 'ai' ? 'secondary' : 'outline'}>
          {cardMode === 'ai'
            ? t('pelago.digest.badgeAi', 'Summary by AI')
            : t('pelago.digest.badgeZero', 'Counts only')}
        </Badge>
      ) : null}
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={busy || offline}
        onClick={onRegenerate}
      >
        <RefreshCw
          className={busy ? 'size-3 animate-spin motion-reduce:animate-none' : 'size-3'}
          aria-hidden
        />
        <span>{t('pelago.digest.refreshSnapshot', 'Refresh data')}</span>
      </Button>
      {onRegenerateWithMode ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy || offline}
          data-pelago-digest-alt-mode={alternateMode}
          title={
            alternateMode === 'ai'
              ? t('pelago.digest.oneShotAiHint', 'Make this card again with a summary by AI, just this once')
              : t('pelago.digest.oneShotZeroHint', 'Update this card with counts only, just this once')
          }
          onClick={() => onRegenerateWithMode(alternateMode)}
        >
          {alternateMode === 'ai' ? (
            <Sparkles className="size-3 text-primary" aria-hidden />
          ) : (
            <Zap className="size-3" aria-hidden />
          )}
          <span>
            {alternateMode === 'ai'
              ? t('pelago.digest.switchToAiBtn', 'AI summary')
              : t('pelago.digest.switchToZeroBtn', 'Counts only')}
          </span>
        </Button>
      ) : null}
      <Button
        type="button"
        size="xs"
        variant="secondary"
        disabled={askChiefDisabled}
        title={askChiefTitle}
        onClick={onAskChief}
      >
        <Crown className="size-3" aria-hidden />
        <span>
          {t('pelago.digest.askChiefBtn', 'Ask {{label}} what to do next', {
            label: chiefInSentence
          })}
        </span>
      </Button>
      <Button type="button" size="xs" variant="ghost" disabled={offline} onClick={onScheduleRoutine}>
        <CalendarClock className="size-3" aria-hidden />
        <span>{scheduleLabel}</span>
      </Button>
    </div>
  )
}
