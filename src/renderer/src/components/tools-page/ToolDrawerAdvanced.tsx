// "Advanced" in the drawer: closed until it is asked for. What a tool service is started with, for which AI programs and
// projects it is on; of a saved key its reference, and the key itself for the owner.
import { useEffect, useRef, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { PelagoCredentialVaultProxyStrip } from '@/components/settings/bots/ztc-shared/PelagoCredentialVaultProxyStrip'
import { PelagoCredentialVaultSecrets } from '@/components/settings/bots/ztc-shared/PelagoCredentialVaultSecrets'
import { useMcpHostPlatform, useMcpServerAgents } from '@/components/settings/mcp-servers/mcp-server-agents'
import { McpServerAgentsGroup } from '@/components/settings/mcp-servers/McpServerAgentsGroup'
import { McpServerLaunchGroup } from '@/components/settings/mcp-servers/McpServerLaunchGroup'
import { McpServerWorkspacesGroup } from '@/components/settings/mcp-servers/McpServerWorkspacesGroup'
import {
  useMcpHostWorkspaces,
  useMcpHostWorkspacesCatalog
} from '@/components/settings/mcp-servers/use-mcp-host-workspaces'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { McpServerList, McpServerView } from '@/runtime/mcp-servers/mcp-servers-client'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { CompanyToolsRow } from './tools-list-rows'

// The groups were made for a page of their own; here they stand without their frames.
const PLAIN_GROUPS =
  'flex flex-col gap-6 [&_[data-settings-group-card]]:rounded-none [&_[data-settings-group-card]]:border-0 [&_[data-settings-group-card]]:bg-transparent [&_[data-settings-group-card]]:px-0 [&_[data-settings-group-card]]:shadow-none'

function ToolServiceSettings({
  target,
  server,
  list,
  isElsewhere,
  isConnectionWanted,
  onDirtyChange,
  onSaved
}: {
  target: RuntimeClientTarget
  server: McpServerView
  list: McpServerList
  /** On another computer the name in words cannot be changed from here. */
  isElsewhere: boolean
  isConnectionWanted: boolean
  onDirtyChange: (isDirty: boolean) => void
  onSaved: () => void
}): React.JSX.Element {
  const agents = useMcpServerAgents(target)
  const workspaces = useMcpHostWorkspaces(target)
  const catalog = useMcpHostWorkspacesCatalog(target)
  const platform = useMcpHostPlatform(target)
  const connection = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (isConnectionWanted) {
      connection.current?.scrollIntoView?.({ block: 'start' })
    }
  }, [isConnectionWanted])
  return (
    <div className={PLAIN_GROUPS}>
      <div ref={connection}>
        <McpServerLaunchGroup
          target={target}
          server={server}
          platform={platform}
          readOnly={server.plugin !== undefined}
          withoutName={!isElsewhere}
          onDirtyChange={onDirtyChange}
          onSaved={onSaved}
        />
      </div>
      {agents && agents.length > 0 ? (
        <McpServerAgentsGroup
          target={target}
          server={server}
          agents={agents}
          agentFiles={list.agentFiles}
          agentProblems={list.agentProblems}
        />
      ) : null}
      <McpServerWorkspacesGroup
        target={target}
        server={server}
        workspaces={workspaces}
        loading={catalog.loading}
        retrying={catalog.retrying}
        onRetry={catalog.canRetry ? catalog.retry : undefined}
      />
    </div>
  )
}

export function ToolDrawerAdvanced({
  row,
  target,
  list,
  isOpen,
  onOpenChange,
  onDirtyChange,
  onSaved
}: {
  row: CompanyToolsRow
  target: RuntimeClientTarget
  list: McpServerList | null
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
  onDirtyChange: (isDirty: boolean) => void
  onSaved: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { tool, entry, server } = row
  const [isConnectionWanted] = useState(isOpen)
  // Once open it stays: closing it must not lose what was typed there.
  const [wasOpened, setWasOpened] = useState(isOpen)
  if (isOpen && !wasOpened) {
    setWasOpened(true)
  }
  return (
    <section className="flex flex-col gap-4 border-t border-border/70 pt-4">
      <Button
        type="button"
        variant="link-muted"
        size="inline"
        className="self-start"
        aria-expanded={isOpen}
        onClick={() => onOpenChange(!isOpen)}
      >
        <ChevronRight className={cn(isOpen && 'rotate-90')} aria-hidden />
        {t('pelago.tools.advanced', 'Advanced')}
      </Button>
      {wasOpened ? (
        <div className={cn('min-w-0 flex-col gap-5', isOpen ? 'flex' : 'hidden')}>
          {tool.detail ? (
            <div className="flex flex-col gap-1.5 text-[13px]">
              <h4 className="text-muted-foreground">{t('pelago.tools.lastAnswer', 'Last answer')}</h4>
              <pre className="scrollbar-sleek max-h-40 overflow-auto font-mono text-xs break-words whitespace-pre-wrap">
                {tool.detail}
              </pre>
            </div>
          ) : null}
          {entry?.proxy ? <PelagoCredentialVaultProxyStrip entry={entry} /> : null}
          {entry ? <PelagoCredentialVaultSecrets key={entry.updatedAt} entry={entry} /> : null}
          {server && list ? (
            <ToolServiceSettings
              target={target}
              server={server}
              list={list}
              isElsewhere={row.isElsewhere}
              isConnectionWanted={isConnectionWanted}
              onDirtyChange={onDirtyChange}
              onSaved={onSaved}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
