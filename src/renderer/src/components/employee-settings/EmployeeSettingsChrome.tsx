// Around the screens of an employee's settings: tab names, the bar with Back, the close button and the offline line.
import { useContext } from 'react'
import { ChevronLeft, CloudOff, X } from 'lucide-react'
import { useBotComputerName } from '@/components/bots/settings-view/BotComputerPage'
import { SettingsControlsOffContext } from '@/components/bots/settings-view/BotSettingsRows'
import type { EmployeeSettingsTab } from '@/components/bots/settings-view/bot-settings-place'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'

export function employeeTabTitle(tab: EmployeeSettingsTab, t: Translate): string {
  switch (tab) {
    case 'profile':
      return t('pelago.employeeSettings.tabProfile', 'Profile')
    case 'permissions':
      return t('pelago.employeeSettings.tabPermissions', 'Permissions')
    case 'runtime':
      return t('pelago.employeeSettings.tabRuntime', 'Runtime')
    case 'tools':
      return t('pelago.employeeSettings.tabTools', 'Tools & skills')
    case 'memory':
      return t('pelago.employeeSettings.tabMemory', 'Memory')
    case 'schedule':
      return t('pelago.employeeSettings.tabSchedule', 'Schedule')
  }
}

/** Where Back leads and what shows, over a subpage and, in Settings, over the tabs too. */
export function EmployeeSettingsBackBar({
  label,
  name,
  title,
  page,
  onBack,
  onClose
}: {
  label: string
  name: string
  title?: string
  page: boolean
  onBack: () => void
  onClose?: () => void
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'flex h-12 min-w-0 shrink-0 items-center gap-1.5 text-sm',
        page ? null : 'border-b border-border pr-5.5 pl-4'
      )}
    >
      <Button variant="ghost" size="icon-sm" aria-label={label} title={label} onClick={onBack}>
        <ChevronLeft />
      </Button>
      <span className={cn('min-w-0 truncate', title ? 'text-muted-foreground' : 'font-semibold')}>
        {name}
      </span>
      {title ? (
        <>
          <span aria-hidden className="shrink-0 text-muted-foreground">
            /
          </span>
          <span aria-current="page" className="shrink-0 font-semibold">
            {title}
          </span>
        </>
      ) : null}
      {onClose ? <EmployeeSettingsClose className="ml-auto" onClose={onClose} /> : null}
    </div>
  )
}

export function EmployeeSettingsOfflineLine({ bot }: { bot: Bot }): React.JSX.Element | null {
  const t = useTranslate()
  const host = useBotComputerName(bot)
  return useContext(SettingsControlsOffContext) ? (
    <p role="status" className="flex items-start gap-2 text-xs leading-4 text-muted-foreground">
      <CloudOff className="mt-px size-3.5 shrink-0" />
      {t('settings.bots.group.offline', 'Can’t reach {{host}}', { host })}
    </p>
  ) : null
}

export function EmployeeSettingsClose({
  className,
  onClose
}: {
  className?: string
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('pelago.common.close', 'Close')
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className={cn('shrink-0', className)}
      aria-label={label}
      title={label}
      onClick={onClose}
    >
      <X />
    </Button>
  )
}
