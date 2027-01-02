// "External access" in Settings > Advanced: what reaches the company from outside. Each part is read only once it is open.
import { Suspense, useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'
import { HostCombobox } from '@/components/host-picker/HostCombobox'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { usePelagoHostSelection } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { useZtcEventsData } from '@/components/ztc-events/ztc-events-client'
import { ZtcLocalWebhookCard } from '@/components/ztc-events/ZtcLocalWebhookCard'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { cn } from '@/lib/class-names'
import { normalizeExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import {
  OUTSIDE_CONNECTION_ANCHORS,
  showOutsideConnectionRequest,
  type OutsideConnection
} from '../navigation/open-outside-connection'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { getAdvancedSearchEntry } from './advanced-search'

const LazyPelagoA2aPanel = lazyWithPreload(
  () =>
    import('@/components/pelago-a2a/PelagoA2aPanel').then((module) => ({
      default: module.PelagoA2aPanel
    })),
  { reloadKey: 'pelago-settings-other-teams' }
)

function LocalWebhook(): React.JSX.Element {
  const { activeHost, activeTarget } = usePelagoHostSelection()
  const offline = useBotHostOffline(activeHost.hostId)
  const { webhook, refresh } = useZtcEventsData({
    hostId: activeHost.hostId,
    target: activeTarget,
    enabled: !offline
  })
  return (
    <ZtcLocalWebhookCard
      key={activeHost.hostId}
      webhook={webhook}
      target={activeTarget}
      onChanged={refresh}
    />
  )
}

function OtherTeams(): React.JSX.Element {
  const { activeHost, activeTarget } = usePelagoHostSelection()
  const offline = useBotHostOffline(activeHost.hostId)
  return (
    <LazyPelagoA2aPanel
      key={activeHost.hostId}
      hostId={activeHost.hostId}
      target={activeTarget}
      offline={offline}
    />
  )
}

export function PelagoOutsideConnections(): React.JSX.Element {
  const t = useTranslate()
  const { activeHost, hostOptions, setSelectedHostId } = usePelagoHostSelection()
  const [open, setOpen] = useState<ReadonlySet<OutsideConnection>>(new Set())
  useEffect(
    () => showOutsideConnectionRequest.listen((which) => setOpen((now) => new Set(now).add(which))),
    []
  )
  const parts = [
    { id: 'other-teams' as const, entry: getAdvancedSearchEntry().otherTeams, Part: OtherTeams },
    { id: 'webhook' as const, entry: getAdvancedSearchEntry().localWebhook, Part: LocalWebhook }
  ]
  return (
    <SettingsGroup
      title={t('pelago.settings.outside.title', 'External access')}
      action={
        hostOptions.length > 1 ? (
          <HostCombobox
            value={activeHost.hostId}
            options={hostOptions}
            size="sm"
            className="w-44"
            ariaLabel={t('ztc.commandCenter.hostPickerAria', 'Select execution host')}
            onChange={(next) => {
              const hostId = normalizeExecutionHostId(next)
              if (hostId) {
                setSelectedHostId(hostId)
              }
            }}
          />
        ) : undefined
      }
    >
      {parts.map(({ id, entry, Part }) => {
        const isOpen = open.has(id)
        return (
          <SearchableSetting key={id} {...entry} id={OUTSIDE_CONNECTION_ANCHORS[id]}>
            <div className="flex items-center justify-between gap-4 py-2">
              <div className="min-w-0 space-y-0.5">
                <div className="text-sm font-medium text-foreground">{entry.title}</div>
                <p className="text-xs text-muted-foreground">{entry.description}</p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-expanded={isOpen}
                aria-label={entry.title}
                onClick={() =>
                  setOpen((now) => {
                    const next = new Set(now)
                    if (!next.delete(id)) {
                      next.add(id)
                    }
                    return next
                  })
                }
              >
                <ChevronDown
                  className={cn(
                    'size-4 transition-transform motion-reduce:transition-none',
                    isOpen && 'rotate-180'
                  )}
                  aria-hidden
                />
              </Button>
            </div>
            {isOpen ? (
              <div className="@container/team-pane pb-3">
                <Suspense fallback={<LoadingSpinner className="size-4" />}>
                  <Part />
                </Suspense>
              </div>
            ) : null}
          </SearchableSetting>
        )
      })}
    </SettingsGroup>
  )
}
