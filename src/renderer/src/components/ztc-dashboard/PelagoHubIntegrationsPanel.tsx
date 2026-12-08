// Unified inline Hub tab consolidating host-scoped MCP Servers and external Source/Task Integrations in one place.
import { useState } from 'react'
import { Blocks, BookOpen, ChevronLeft, ListChecks, Plug } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { IntegrationsPane } from '../settings/integrations/IntegrationsPane'
import type { McpServerSubPage } from '../settings/mcp-servers/mcp-server-sub-page'
import { McpServersSettings } from '../settings/mcp-servers/McpServersSettings'

type HubIntegrationsSubTab = 'mcp' | 'providers'

export function PelagoHubIntegrationsPanel({
  target,
  hasMultipleHosts,
  mcpSubPage,
  onMcpSubPage
}: {
  target: RuntimeClientTarget
  hasMultipleHosts: boolean
  mcpSubPage: McpServerSubPage | null
  onMcpSubPage: (next: McpServerSubPage | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [subTab, setSubTab] = useState<HubIntegrationsSubTab>('mcp')

  const openSettingsPane = (pane: 'tasks' | 'linear') => {
    const state = useAppStore.getState()
    state.openSettingsTarget({ pane, repoId: null })
    state.openSettingsPage()
  }

  return (
    <Tabs
      value={subTab}
      onValueChange={(value) => {
        if (value === 'mcp' || value === 'providers') {
          if (value === 'providers') {
            onMcpSubPage(null)
          }
          setSubTab(value)
        }
      }}
      data-pelago-hub-integrations=""
      className="w-full"
    >
      <div className="mb-5 flex min-h-9 flex-wrap items-stretch justify-between gap-x-2 border-b border-border">
        <TabsList
          variant="line"
          size="header"
          aria-label={t('ztc.hub.integrations.tabsAria', 'Tools and integrations sections')}
        >
          <TabsTrigger value="mcp">
            <Plug className="size-3.5" aria-hidden />
            <span>{t('ztc.hub.integrations.mcpTab', 'MCP Servers')}</span>
          </TabsTrigger>
          <TabsTrigger value="providers">
            <Blocks className="size-3.5" aria-hidden />
            <span>{t('ztc.hub.integrations.providersTab', 'External Services')}</span>
          </TabsTrigger>
        </TabsList>

        <div className="flex flex-wrap items-center gap-1.5 py-1">
          {subTab === 'mcp' && mcpSubPage ? (
            <Button type="button" size="xs" variant="ghost" onClick={() => onMcpSubPage(null)}>
              <ChevronLeft className="size-3.5" aria-hidden />
              <span>{t('settings.mcpServers.backToList', 'Back to MCP servers')}</span>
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
                <span>{t('ztc.hub.integrations.taskSourcesBtn', 'Task source filters')}</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => openSettingsPane('linear')}
              >
                <BookOpen className="size-3.5" aria-hidden />
                <span>{t('ztc.hub.integrations.linearSkillBtn', 'Linear skill')}</span>
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <TabsContent value="mcp">
        <div className="flex flex-col gap-5">
          {mcpSubPage ? null : (
            <p className="text-xs text-muted-foreground">
              {hasMultipleHosts
                ? t(
                    'ztc.hub.integrations.mcpDesc',
                    'Manage host MCP servers shared across coding agents and bots. Switch hosts in the top-right picker.'
                  )
                : t(
                    'ztc.hub.integrations.mcpDescSingleHost',
                    'Manage MCP servers shared across coding agents and bots on this host.'
                  )}
            </p>
          )}
          <McpServersSettings target={target} subPage={mcpSubPage} onSubPage={onMcpSubPage} />
        </div>
      </TabsContent>

      <TabsContent value="providers">
        <div className="flex flex-col gap-4">
          <p className="text-xs text-muted-foreground">
            {t(
              'ztc.hub.integrations.providersDesc',
              'Connect GitHub, GitLab, Bitbucket, Azure DevOps, Gitea, Linear, and Jira using your desktop workspace credentials. Connected providers automatically appear in Code → Issues & PRs.'
            )}
          </p>
          <IntegrationsPane />
        </div>
      </TabsContent>
    </Tabs>
  )
}
