// Compact header dropdown for generating morning/weekly digests and explicit footer actions on digest cards.
import { useState } from 'react'
import { CalendarClock, ChevronDown, Crown, FileBarChart2, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoDigestPeriod } from '../../../../shared/ztc-bots/pelago-operating-digest'

export function PelagoBriefingDigestMenu({
  busy,
  offline,
  onGenerate
}: {
  busy: boolean
  offline: boolean
  onGenerate: (period: PelagoDigestPeriod, pin: boolean, explicitPin?: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [pinOnGenerate, setPinOnGenerate] = useState(true)
  const [pinTouched, setPinTouched] = useState(false)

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
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
          ) : (
            <FileBarChart2 className="size-3.5" aria-hidden />
          )}
          <span>{t('pelago.digest.generateMenu', 'Digest')}</span>
          <ChevronDown className="size-3 opacity-65" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6}>
        <DropdownMenuLabel>
          {t('pelago.digest.menuHeading', 'Zero-token snapshot')}
        </DropdownMenuLabel>
        <DropdownMenuItem
          disabled={busy || offline}
          onSelect={() => onGenerate('daily', pinOnGenerate, pinTouched)}
        >
          <span>{t('pelago.digest.generateDaily', 'Morning digest (24h)')}</span>
        </DropdownMenuItem>
        <DropdownMenuItem
          disabled={busy || offline}
          onSelect={() => onGenerate('weekly', pinOnGenerate, pinTouched)}
        >
          <span>{t('pelago.digest.generateWeekly', 'Weekly review (7d)')}</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem
          checked={pinOnGenerate}
          onCheckedChange={(checked) => {
            setPinOnGenerate(Boolean(checked))
            setPinTouched(true)
          }}
        >
          <span>{t('pelago.digest.pinGenerated', 'Pin generated digest')}</span>
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function PelagoDigestCardFooter({
  period,
  busy,
  hasChief,
  offline,
  onRegenerate,
  onAskChief,
  onScheduleRoutine
}: {
  period: PelagoDigestPeriod
  busy: boolean
  hasChief: boolean
  offline: boolean
  onRegenerate: () => void
  onAskChief: () => void
  onScheduleRoutine: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const scheduleLabel =
    period === 'daily'
      ? t('pelago.digest.scheduleDaily', 'Schedule daily routine')
      : t('pelago.digest.scheduleWeekly', 'Schedule weekly routine')

  return (
    <div
      data-pelago-digest-footer={period}
      className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2.5"
    >
      <Button
        type="button"
        size="xs"
        variant="outline"
        disabled={busy || offline}
        onClick={onRegenerate}
      >
        <RefreshCw className={busy ? 'size-3 animate-spin' : 'size-3'} aria-hidden />
        <span>{t('pelago.digest.refreshSnapshot', 'Refresh data')}</span>
      </Button>
      <Button
        type="button"
        size="xs"
        variant="secondary"
        disabled={!hasChief || busy || offline}
        title={
          hasChief
            ? t('pelago.digest.askChiefHint', 'Open Chief chat with this summary as a draft')
            : t('pelago.digest.askChiefNoChief', 'Appoint a Chief first to request a review')
        }
        onClick={onAskChief}
      >
        <Crown className="size-3" aria-hidden />
        <span>{t('pelago.digest.askChiefBtn', 'Ask Chief to review')}</span>
      </Button>
      <Button type="button" size="xs" variant="ghost" onClick={onScheduleRoutine}>
        <CalendarClock className="size-3" aria-hidden />
        <span>{scheduleLabel}</span>
      </Button>
    </div>
  )
}
