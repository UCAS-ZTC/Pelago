// Unified inline Hub tab consolidating host-scoped MCP Servers, External Services, IM Channels, and Cross-Team A2A.
import { useState } from 'react'
import { Blocks, BookOpen, ChevronLeft, Globe, ListChecks, MessageSquare, Plug } from 'lucide-react'
import { lazyWithPreload } from '@/app-shell/startup/lazy-with-retry'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { useLinearProviderConnected } from '@/lib/work-items/linear/useLinearProviderConnected'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { LinearApiKeyDialog } from '../integrations/task-trackers/linear-api-key-dialog'
import type { McpServerSubPage } from '../settings/mcp-servers/mcp-server-sub-page'
import { DashboardSectionBoundary } from './PelagoDashboardErrorFallbacks'

const LazyMcpServersSettings = lazyWithPreload(
  () =>
    import('../settings/mcp-servers/McpServersSettings').then((module) => ({
      default: module.McpServersSettings
    })),
  { reloadKey: 'pelago-integrations-mcp' }
)

const LazyIntegrationsPane = lazyWithPreload(
  () =>
    import('../settings/integrations/IntegrationsPane').then((module) => ({
      default: module.IntegrationsPane
    })),
  { reloadKey: 'pelago-integrations-providers' }
)

const LazyPelagoImBridgePanel = lazyWithPreload(
  () =>
    import('../pelago-im-bridge/PelagoImBridgePanel').then((module) => ({
      default: module.PelagoImBridgePanel
    })),
  { reloadKey: 'pelago-integrations-im-bridge' }
)

const LazyPelagoA2aPanel = lazyWithPreload(
  () =>
    import('../pelago-a2a/PelagoA2aPanel').then((module) => ({
      default: module.PelagoA2aPanel
    })),
  { reloadKey: 'pelago-integrations-a2a' }
)

export function PelagoHubIntegrationsPanel({
  hostId,
  target,
  hasMultipleHosts,
  offline = false,
  mcpSubPage,
  onMcpSubPage
}: {
  hostId: ExecutionHostId
  target: RuntimeClientTarget
  hasMultipleHosts: boolean
  offline?: boolean
  mcpSubPage: McpServerSubPage | null
  onMcpSubPage: (next: McpServerSubPage | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const linearConnected = useLinearProviderConnected()
  const [linearDialogOpen, setLinearDialogOpen] = useState(false)
  const subTab = useAppStore((s) => s.ztcIntegrationsSubTab)
  const setSubTab = useAppStore((s) => s.setZtcIntegrationsSubTab)

  const openSettingsPane = (pane: 'tasks' | 'linear') => {
    const state = useAppStore.getState()
    state.openSettingsTarget({ pane, repoId: null })
    state.openSettingsPage()
  }

  return (
    <Tabs
      value={subTab}
      onValueChange={(value) => {
        if (value === 'mcp' || value === 'providers' || value === 'im-bridge' || value === 'a2a') {
          if (value !== 'mcp') {
            onMcpSubPage(null)
          }
          setSubTab(value)
        }
      }}
      data-pelago-hub-integrations=""
      className="flex min-h-0 w-full flex-1 flex-col"
    >
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <TabsList
          variant="default"
          size="segmented"
          aria-label={t('ztc.hub.integrations.tabsAria', 'Tools and integrations sections')}
        >
          <TabsTrigger
            value="mcp"
            onPointerEnter={() => LazyMcpServersSettings.preload()}
            onFocus={() => LazyMcpServersSettings.preload()}
          >
            <Plug className="size-3.5" aria-hidden />
            <span>{t('ztc.hub.integrations.mcpTab', 'Connected Tools')}</span>
          </TabsTrigger>
          <TabsTrigger
            value="providers"
            onPointerEnter={() => LazyIntegrationsPane.preload()}
            onFocus={() => LazyIntegrationsPane.preload()}
          >
            <Blocks className="size-3.5" aria-hidden />
            <span>{t('ztc.hub.integrations.providersTab', 'Online Services')}</span>
          </TabsTrigger>
          <TabsTrigger
            value="im-bridge"
            data-pelago-tab-im-bridge=""
            onPointerEnter={() => LazyPelagoImBridgePanel.preload()}
            onFocus={() => LazyPelagoImBridgePanel.preload()}
          >
            <MessageSquare className="size-3.5" aria-hidden />
            <span>{t('ztc.hub.integrations.imBridgeTab', 'Chat Apps')}</span>
          </TabsTrigger>
          <TabsTrigger
            value="a2a"
            data-pelago-tab-a2a=""
            onPointerEnter={() => LazyPelagoA2aPanel.preload()}
            onFocus={() => LazyPelagoA2aPanel.preload()}
          >
            <Globe className="size-3.5" aria-hidden />
            <span>{t('ztc.hub.integrations.a2aTab', 'Other Teams')}</span>
          </TabsTrigger>
        </TabsList>

        <div className="flex flex-wrap items-center gap-1.5">
          {subTab === 'mcp' && mcpSubPage ? (
            <Button type="button" size="xs" variant="ghost" onClick={() => onMcpSubPage(null)}>
              <ChevronLeft className="size-3.5" aria-hidden />
              <span>{t('settings.mcpServers.backToList', 'Back to connected tools')}</span>
            </Button>
          ) : null}
          {subTab === 'providers' ? (
            <>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => openSettingsPane('tasks')}
              >
                <ListChecks className="size-3.5" aria-hidden />
                <span>{t('ztc.hub.integrations.taskSourcesBtn', 'Task filters')}</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => {
                  if (linearConnected) {
                    openSettingsPane('linear')
                  } else {
                    setLinearDialogOpen(true)
                  }
                }}
              >
                <BookOpen className="size-3.5" aria-hidden />
                <span>
                  {linearConnected
                    ? t('ztc.hub.integrations.linearSkillBtn', 'Linear skill')
                    : t('pelago.hub.integrations.linearSetupBtn', 'Linear setup')}
                </span>
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <TabsContent value="mcp">
        {subTab === 'mcp' ? (
          <div className="flex flex-col gap-5">
            {mcpSubPage ? null : (
              <p className="max-w-[68ch] text-xs leading-relaxed text-muted-foreground">
                {hasMultipleHosts
                  ? t(
                      'ztc.hub.integrations.mcpDesc',
                      'Connected tools (MCP) let your employees work directly with outside apps—such as querying databases or operating design software. Switch computers in the top-right menu.'
                    )
                  : t(
                      'ztc.hub.integrations.mcpDescSingleHost',
                      'Connected tools (MCP) let your employees work directly with outside apps on this computer—such as querying databases or operating design software.'
                    )}
                {target.kind === 'local' ? (
                  <>
                    {' '}
                    <Button
                      type="button"
                      size="xs"
                      variant="link"
                      onClick={() =>
                        useAppStore.getState().openZtcDashboardPage('shared', { sharedTab: 'vault' })
                      }
                    >
                      {t('pelago.companyTool.table.openAll', 'See all tools of the company and their state')}
                    </Button>
                  </>
                ) : null}
              </p>
            )}
            <DashboardSectionBoundary
              boundaryId="pelago.integrations.mcp"
              resetKey={`${hostId}:mcp`}
              compact
            >
              <LazyMcpServersSettings
                target={target}
                subPage={mcpSubPage}
                onSubPage={onMcpSubPage}
              />
            </DashboardSectionBoundary>
          </div>
        ) : null}
      </TabsContent>

      <TabsContent value="providers">
        {subTab === 'providers' ? (
          <DashboardSectionBoundary
            boundaryId="pelago.integrations.providers"
            resetKey={`${hostId}:providers`}
            compact
          >
            <LazyIntegrationsPane />
          </DashboardSectionBoundary>
        ) : null}
      </TabsContent>

      <TabsContent value="im-bridge">
        {subTab === 'im-bridge' ? (
          <DashboardSectionBoundary
            boundaryId="pelago.integrations.im-bridge"
            resetKey={`${hostId}:im-bridge`}
            compact
          >
            <LazyPelagoImBridgePanel hostId={hostId} target={target} offline={offline} />
          </DashboardSectionBoundary>
        ) : null}
      </TabsContent>

      <TabsContent value="a2a">
        {subTab === 'a2a' ? (
          <DashboardSectionBoundary
            boundaryId="pelago.integrations.a2a"
            resetKey={`${hostId}:a2a`}
            compact
          >
            <LazyPelagoA2aPanel hostId={hostId} target={target} offline={offline} />
          </DashboardSectionBoundary>
        ) : null}
      </TabsContent>
      {linearDialogOpen ? (
        <LinearApiKeyDialog open onOpenChange={setLinearDialogOpen} />
      ) : null}
    </Tabs>
  )
}
