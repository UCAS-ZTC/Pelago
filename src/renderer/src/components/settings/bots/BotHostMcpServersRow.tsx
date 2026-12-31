// Bot settings › Tools: whether the bot's sessions also take its host's MCP servers (Settings › MCP
// servers), above the tools only it has. Shown only by a host that serves them.
import React, { useId, useState } from 'react'
import { ChevronDown, Plug } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { botTarget, callBotRpc } from '@/lib/bot-hosts'
import { botToolErrorMessage } from '@/components/bots/bot-tools-client'
import { changed } from '@/components/bots/bot-tools-revision'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotHostSharedTool } from '../../../../../shared/bot-tools'
import { normalizeMcpAgentId, type McpServer } from '../../../../../shared/mcp-servers/mcp-servers'
import type { McpServerList } from '@/runtime/mcp-servers/mcp-servers-client'
import { ztcIsHostMcpDisabledForBot } from '../../../../../shared/ztc-bots/ztc-bot-shared-defaults'
import { openMcpServersSettings } from '../navigation/open-mcp-servers-settings'
import { useMcpServers, useStableMcpTarget } from '../mcp-servers/use-mcp-servers'
import { mcpAgentLabel, mcpAgentProblemText, mcpServerTitle } from '../mcp-servers/mcp-server-words'

function HostServerNames({
  bot,
  list,
  agentAllowed,
  restrictedByAudience
}: {
  bot: Bot
  list: McpServerList | null
  agentAllowed: readonly { id: string; name: string }[]
  restrictedByAudience: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const agentId = normalizeMcpAgentId(bot.agent)
  const agentProblem = list?.agentProblems?.[agentId] ?? list?.agentProblems?.[bot.agent]

  if (agentProblem) {
    const problemText = mcpAgentProblemText(agentId, agentProblem, t)
    return (
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span
          aria-hidden
          className={cn(
            'size-1.5 shrink-0 rounded-full',
            agentProblem.kind === 'blocked' ? 'bg-status-warning' : 'bg-muted-foreground/40'
          )}
        />
        <span className="truncate" title={problemText}>
          {problemText}
        </span>
      </span>
    )
  }

  if (!list) {
    return <span className="block truncate text-xs text-muted-foreground" />
  }

  const activeNames = agentAllowed
    .filter((server) => !ztcIsHostMcpDisabledForBot(server.id, server.name, bot.disabledHostMcpIds))
    .map((server) => mcpServerTitle(server.name))
  const mutedCount = agentAllowed.length - activeNames.length

  let text: string
  if (activeNames.length > 0) {
    text =
      mutedCount > 0
        ? t('ztc.hostMcp.mutedInline', '{{names}} ({{count}} muted)', {
            names: activeNames.join(', '),
            count: mutedCount
          })
        : activeNames.join(', ')
  } else if (list.servers.length === 0) {
    text = t('settings.bots.tools.hostMcpNone', 'None on this host yet')
  } else if (restrictedByAudience) {
    text = t('ztc.hostMcp.restrictedToOthers', 'Limited to other teams or employees')
  } else if (agentAllowed.length === 0) {
    text = t('settings.bots.tools.hostMcpOffForAgent', 'All host servers are off for {{agent}}', {
      agent: mcpAgentLabel(agentId)
    })
  } else {
    text = t('ztc.hostMcp.allMutedOnBot', '{{count}} muted on this bot', { count: mutedCount })
  }

  return (
    <span className="block truncate text-xs text-muted-foreground" title={text}>
      {text}
    </span>
  )
}

function isServerAllowedForBot(
  server: McpServer,
  bot: Bot,
  enabled: boolean,
  hostShared: readonly BotHostSharedTool[] | undefined
): boolean {
  // The host knows who a server is for, nested departments included. An empty list may also mean it could not be read.
  if (enabled && hostShared?.length) {
    return hostShared.some((entry) =>
      entry.id ? entry.id === server.id : entry.name === server.name
    )
  }
  const audience = server.forWhom
  if (!audience || audience.who === 'everyone') {
    return true
  }
  if (audience.who === 'employees') {
    return audience.employeeIds.includes(bot.id)
  }
  return Boolean(bot.org?.departmentId && audience.departmentIds.includes(bot.org.departmentId))
}

export function BotHostMcpServersRow({
  bot,
  enabled,
  hostShared
}: {
  bot: Bot
  enabled: boolean
  hostShared?: readonly BotHostSharedTool[]
}): React.JSX.Element {
  const t = useTranslate()
  const target = useStableMcpTarget(botTarget(bot))
  const { list } = useMcpServers(target)
  const [saving, setSaving] = useState(false)
  const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(() => new Set())
  const [expanded, setExpanded] = useState(false)
  const panelId = useId()
  const title = t('settings.bots.tools.hostMcp', 'Your MCP servers')
  const agentId = normalizeMcpAgentId(bot.agent)
  const byAgent = (list?.servers ?? []).filter((server) => !server.agentsOff.includes(agentId))
  const agentAllowed = byAgent.filter((server) =>
    isServerAllowedForBot(server, bot, enabled, hostShared)
  )
  const restrictedByAudience = byAgent.length > 0 && agentAllowed.length === 0
  const set = (next: boolean): void => {
    setSaving(true)
    void callBotRpc(bot, 'bots.tools.setHostMcpServers', { botId: bot.id, enabled: next })
      .then(changed)
      .catch((error: unknown) => toast.error(botToolErrorMessage(error)))
      .finally(() => setSaving(false))
  }
  const setServerEnabled = (serverId: string, serverEnabled: boolean): void => {
    setSavingIds((current) => {
      const next = new Set(current)
      next.add(serverId)
      return next
    })
    void callBotRpc(bot, 'bots.tools.setHostMcpServerDisabled', {
      botId: bot.id,
      serverId,
      disabled: !serverEnabled
    })
      .then(changed)
      .catch((error: unknown) => toast.error(botToolErrorMessage(error)))
      .finally(() =>
        setSavingIds((current) => {
          if (!current.has(serverId)) {
            return current
          }
          const next = new Set(current)
          next.delete(serverId)
          return next
        })
      )
  }
  return (
    <div>
      <div className="flex items-center gap-3 px-4 py-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
          <Plug className="size-4 text-muted-foreground" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium">{title}</span>
          <HostServerNames
            bot={bot}
            list={list}
            agentAllowed={agentAllowed}
            restrictedByAudience={restrictedByAudience}
          />
        </span>
        {enabled && agentAllowed.length > 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-expanded={expanded}
            aria-controls={panelId}
            aria-label={
              expanded
                ? t('ztc.hostMcp.hideServers', 'Hide shared MCP servers')
                : t('ztc.hostMcp.showServers', 'Show shared MCP servers')
            }
            onClick={() => setExpanded((value) => !value)}
          >
            <ChevronDown
              className={cn(
                'size-4 text-muted-foreground transition-transform',
                expanded && 'rotate-180'
              )}
              aria-hidden
            />
          </Button>
        ) : null}
        <Button
          type="button"
          variant="link-muted"
          size="inlineText"
          className="shrink-0"
          onClick={() => openMcpServersSettings(target)}
        >
          {t('settings.bots.tools.hostMcpManage', 'Manage')}
        </Button>
        <Switch
          checked={enabled}
          disabled={saving}
          pending={saving ? 'saving' : undefined}
          aria-label={title}
          onCheckedChange={set}
        />
      </div>
      {enabled && expanded && agentAllowed.length > 0 ? (
        <div id={panelId} className="border-t border-border/60 bg-muted/20 px-4 py-2 pl-15">
          <ul className="flex flex-col gap-1">
            {agentAllowed.map((server) => {
              const muted = ztcIsHostMcpDisabledForBot(
                server.id,
                server.name,
                bot.disabledHostMcpIds
              )
              const label = mcpServerTitle(server.name)
              return (
                <li key={server.id} className="flex h-7 items-center justify-between gap-2 text-sm">
                  <span
                    className={cn('truncate', muted && 'text-muted-foreground line-through')}
                    title={server.name}
                  >
                    {label}
                  </span>
                  <Switch
                    checked={!muted}
                    disabled={savingIds.has(server.id)}
                    aria-label={label}
                    onCheckedChange={(checked) => setServerEnabled(server.id, checked)}
                  />
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
