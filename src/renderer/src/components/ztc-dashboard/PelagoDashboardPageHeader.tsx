// Page header bar shared across Pelago Home, Team, Tools & Integrations, and Events surfaces.
import { Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { HostCombobox, type HostComboboxOption } from '../host-picker/HostCombobox'
import { RailPageHeader, RailPageRefreshButton } from '../rail-page/RailPageHeader'

export function PelagoDashboardPageHeader({
  isHome,
  isTeam,
  isIntegrations,
  isPipelines = false,
  cardCount,
  filteredCardCount,
  activeHostId,
  hostOptions,
  showOverview,
  refreshBusy,
  onSelectHost,
  onToggleOverview,
  onOpenTemplates,
  onRefresh,
  onClose
}: {
  isHome: boolean
  isTeam: boolean
  isIntegrations: boolean
  isPipelines?: boolean
  cardCount: number
  filteredCardCount: number
  activeHostId: string
  hostOptions: readonly HostComboboxOption[]
  showOverview: boolean
  refreshBusy: boolean
  onSelectHost: (hostId: string) => void
  onToggleOverview: () => void
  onOpenTemplates: () => void
  onRefresh: () => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <RailPageHeader
      portalToTopBar={false}
      title={
        isHome
          ? t('ztc.home.title', 'Pelago Home')
          : isTeam
            ? t('ztc.team.title', 'Bot Team & Governance')
            : isIntegrations
              ? t('ztc.hub.integrationsTitle', 'Tools & Integrations')
              : isPipelines
                ? t('pelago.pipelines.title', 'Workflows')
                : t('ztc.hub.eventsTitle', 'Events & Local Webhook')
      }
      count={isHome && cardCount > 0 ? filteredCardCount : undefined}
      close={{
        label: t('ztc.commandCenter.close', 'Close Command Center'),
        tooltip: t('ztc.commandCenter.close', 'Close Command Center'),
        onClose
      }}
      actions={
        <div className="flex items-center gap-1.5">
          {hostOptions.length > 1 ? (
            <HostCombobox
              value={activeHostId}
              options={[...hostOptions]}
              size="xs"
              className="w-40"
              ariaLabel={t('ztc.commandCenter.hostPickerAria', 'Select execution host')}
              onChange={onSelectHost}
            />
          ) : null}
          {isHome ? (
            <Button
              size="toolbar"
              aria-pressed={showOverview}
              variant={showOverview ? 'secondary' : 'outline'}
              onClick={onToggleOverview}
            >
              {t('ztc.commandCenter.tasksAndRoutines', 'Tasks & schedules')}
            </Button>
          ) : null}
          {isTeam ? (
            <Button size="toolbar" variant="outline" onClick={onOpenTemplates}>
              <Sparkles className="size-3.5" />
              <span>{t('ztc.home.askChief.browseTemplates', 'Browse employee templates')}</span>
            </Button>
          ) : null}
          {isHome || isTeam ? (
            <RailPageRefreshButton
              label={t('ztc.commandCenter.refresh', 'Refresh dashboard')}
              busy={refreshBusy}
              onRefresh={onRefresh}
            />
          ) : null}
        </div>
      }
    />
  )
}
