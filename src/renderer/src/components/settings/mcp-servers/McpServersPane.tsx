// Settings › MCP servers: the picked host's servers by where they come from. Yours (added in Orca),
// From plugins, and In your agents (set up inside an agent, with Move to Orca).
import React, { useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { mcpMoveRemovesFrom } from '../../../../../shared/mcp-servers/mcp-servers'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { McpServerView } from '@/runtime/mcp-servers/mcp-servers-client'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { useMcpServers, useStableMcpTarget } from './use-mcp-servers'
import { useMcpServerAgents } from './mcp-server-agents'
import { useMcpHostWorkspaces } from './use-mcp-host-workspaces'
import { summarizeMcpWorkspaces } from './mcp-server-workspace-choice'
import {
  mcpAgentNames,
  mcpAgentsSummary,
  mcpServerLine,
  mcpServerOffersSignIn,
  mcpServerStatus,
  mcpServerTitle,
  mcpWorkspacesSummaryText
} from './mcp-server-words'
import { McpAddServerRow, McpDiscoveredRow, McpServerListRow } from './McpServerRows'
import { McpServerSignInDialog, type McpSignInServer } from './McpServerSignInDialog'
import { AddToolDialog } from '@/components/tools-page/AddToolDialog'
import { McpServersAddDialog } from './McpServersAddDialog'
import { McpEmptyHost } from './McpEmptyHost'
import { useMcpCopyFromLocal } from './use-mcp-copy-from-local'
import { useMcpFoundServers } from './use-mcp-found-servers'

export function McpServersPane({
  target: given,
  hostName,
  onOpenServer
}: {
  target: RuntimeClientTarget
  hostName: string
  onOpenServer: (id: string, title: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const target = useStableMcpTarget(given)
  const { list, discovered, problems, error, refreshing, checkingProblems, refresh } =
    useMcpServers(target, true)
  const agents = useMcpServerAgents(target)
  const workspaces = useMcpHostWorkspaces(target)
  const [adding, setAdding] = useState(false)
  const [pasting, setPasting] = useState(false)
  const [signingIn, setSigningIn] = useState<McpSignInServer | null>(null)
  const { moving, move, runImport } = useMcpFoundServers(target)
  const { copyProgress, runCopyFromLocal } = useMcpCopyFromLocal(target)

  if (!list) {
    return (
      <div className="space-y-3 px-1" role="status">
        {error ? (
          <>
            <p className="text-sm text-destructive">{error}</p>
            <Button variant="outline" size="sm" onClick={refresh}>
              <RefreshCw />
              {t('settings.mcpServers.retry', 'Retry')}
            </Button>
          </>
        ) : (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            <span>{t('settings.mcpServers.loading', 'Loading connected tools…')}</span>
          </div>
        )}
      </div>
    )
  }

  const own = list.servers.filter((server) => !server.plugin)
  const fromPlugins = list.servers.filter((server) => server.plugin)
  const summary = (server: McpServerView): string => {
    const agentWords = mcpAgentsSummary(server, agents, t)
    const where = summarizeMcpWorkspaces(server.workspaces, workspaces)
    return where.kind === 'all'
      ? agentWords
      : `${agentWords} · ${mcpWorkspacesSummaryText(where, t)}`
  }
  const row = (server: McpServerView, line: string): React.JSX.Element => {
    const title = mcpServerTitle(server.name)
    return (
      <McpServerListRow
        key={server.id}
        name={server.name}
        detail={server.detail}
        line={line}
        status={mcpServerStatus(server, problems[server.id], hostName, t)}
        summary={summary(server)}
        onOpen={() => onOpenServer(server.id, title)}
        onSignIn={
          mcpServerOffersSignIn(server, problems[server.id])
            ? () => setSigningIn({ id: server.id, name: server.name, detail: server.detail })
            : undefined
        }
      />
    )
  }

  const movable = discovered.filter(
    (server) => server.movable && mcpMoveRemovesFrom(server).length > 0
  )
  const foundAgents = mcpAgentNames(
    [...new Set(discovered.flatMap((server) => server.agents))],
    locale
  )
  const canOpenLocalFile = target.kind === 'local' && !isPairedWebClientWindow()
  // Only this computer has the vault a pasted key goes to.
  const openAdd = () => (canOpenLocalFile ? setPasting(true) : setAdding(true))
  const firstRun = own.length === 0 && discovered.length > 0
  const isBusyRefreshing = refreshing || checkingProblems
  const refreshButton = (
    <Button variant="ghost" size="xs" disabled={isBusyRefreshing} onClick={refresh}>
      <RefreshCw className={isBusyRefreshing ? 'size-3.5 animate-spin' : 'size-3.5'} />
      {t('settings.mcpServers.refresh', 'Refresh')}
    </Button>
  )
  const foundGroup =
    discovered.length > 0 ? (
      <SettingsGroup
        title={t('settings.mcpServers.found.title', 'Found in other AI tools')}
        description={
          firstRun
            ? t('settings.mcpServers.found.summary', 'Found {{count}} servers in {{agents}}', {
                count: discovered.length,
                agents: foundAgents,
                defaultValue_one: 'Found {{count}} server in {{agents}}'
              })
            : undefined
        }
        action={
          firstRun && movable.length > 1 ? (
            <Button
              variant="outline"
              size="sm"
              disabled={moving.size > 0}
              onClick={() => void move(movable)}
            >
              {t('settings.mcpServers.found.moveAll', 'Move all to Orca')}
            </Button>
          ) : undefined
        }
      >
        {discovered.map((server) => (
          <McpDiscoveredRow
            key={server.key}
            server={server}
            busy={moving.has(server.key)}
            onMove={() => void move([server])}
            onCopy={() => runImport([server], 'copy')}
            onOpenFile={
              canOpenLocalFile
                ? (path) => void window.api.shell.openFilePath(path, getRuntimeTargetHostId(target))
                : undefined
            }
          />
        ))}
      </SettingsGroup>
    ) : null
  const addRow = (
    <McpAddServerRow
      label={t('settings.mcpServers.addServer', 'Add tool')}
      onOpen={openAdd}
    />
  )
  const empty = own.length === 0 && fromPlugins.length === 0 && discovered.length === 0

  return (
    <>
      {error ? (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3"
          role="alert"
        >
          <p className="min-w-0 flex-1 text-sm text-destructive">{error}</p>
          <Button variant="outline" size="sm" onClick={refresh}>
            <RefreshCw />
            {t('settings.mcpServers.retry', 'Retry')}
          </Button>
        </div>
      ) : null}
      {copyProgress ? (
        <div
          className="flex items-center gap-2 rounded-xl border border-border bg-card/50 px-4 py-3 text-sm text-muted-foreground"
          role="status"
        >
          <Loader2 className="size-4 shrink-0 animate-spin" />
          <span>
            {t(
              'settings.mcpServers.empty.copyProgress',
              'Copying servers from {{host}} ({{done}} of {{total}})… Saved keys and sign-ins aren’t copied.',
              {
                host: copyProgress.fromHost,
                done: copyProgress.done,
                total: copyProgress.total
              }
            )}
          </span>
        </div>
      ) : null}
      {empty ? (
        <McpEmptyHost
          target={target}
          hostName={hostName}
          copying={copyProgress !== null}
          refreshing={isBusyRefreshing}
          onAdd={openAdd}
          onRefresh={refresh}
          onCopyFromLocal={runCopyFromLocal}
        />
      ) : (
        <>
          {firstRun ? foundGroup : null}
          <SettingsGroup title={t('settings.mcpServers.yours', 'Your tools')} action={refreshButton}>
            {own.map((server) => row(server, mcpServerLine(server)))}
            {addRow}
          </SettingsGroup>
          {fromPlugins.length > 0 ? (
            <SettingsGroup title={t('settings.mcpServers.fromPlugins', 'From plugins')}>
              {fromPlugins.map((server) => row(server, server.plugin?.name ?? ''))}
            </SettingsGroup>
          ) : null}
          {firstRun ? null : foundGroup}
        </>
      )}
      {canOpenLocalFile ? (
        <AddToolDialog
          open={pasting}
          isOwn
          target={target}
          hostName={hostName}
          servers={list.servers}
          onClose={() => setPasting(false)}
          onSaved={async () => refresh()}
          onOpenServer={(id) => onOpenServer(id, t('settings.mcpServers.serverFallbackTitle', 'MCP server'))}
          onCheckOnline={refresh}
        />
      ) : null}
      <McpServersAddDialog
        target={target}
        servers={list.servers}
        open={adding}
        onOpenChange={setAdding}
        onSignIn={setSigningIn}
        onManage={(server) => onOpenServer(server.id, mcpServerTitle(server.name))}
      />
      <McpServerSignInDialog
        target={target}
        hostName={hostName}
        server={signingIn}
        onClose={() => setSigningIn(null)}
      />
    </>
  )
}
