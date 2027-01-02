// Takes over the tools that were set up in other AI programs: moved with the owner's yes, or copied.
import { useState } from 'react'
import { toast } from 'sonner'
import { botToolErrorMessage } from '@/components/bots/bot-tools-client'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { importMcpServer } from '@/runtime/mcp-servers/mcp-servers-client'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  mcpMoveRemovesFrom,
  type DiscoveredMcpServer
} from '../../../../../shared/mcp-servers/mcp-servers'
import { showMcpServerChangeToast } from './mcp-server-change-toast'
import { mcpAgentNames, mcpServerTitle } from './mcp-server-words'

export function useMcpFoundServers(target: RuntimeClientTarget): {
  /** Keys of those on their way. */
  moving: ReadonlySet<string>
  move: (servers: readonly DiscoveredMcpServer[]) => Promise<void>
  runImport: (servers: readonly DiscoveredMcpServer[], mode: 'move' | 'copy') => void
} {
  const t = useTranslate()
  const locale = useIntlLocale()
  const confirm = useConfirmationDialog()
  const mountedRef = useMountedRef()
  const [moving, setMoving] = useState<ReadonlySet<string>>(new Set())
  const runImport = (servers: readonly DiscoveredMcpServer[], mode: 'move' | 'copy'): void => {
    const keys = servers.map((server) => server.key)
    setMoving((current) => new Set([...current, ...keys]))
    let imported = 0
    void (async () => {
      // One at a time: each move edits the same agent files.
      for (const server of servers) {
        await importMcpServer(target, server, mode)
        imported += 1
      }
      const title =
        mode === 'copy'
          ? t('settings.mcpServers.found.copied', 'Copied {{name}} to Orca', {
              name: mcpServerTitle(servers[0]?.name ?? '')
            })
          : imported === 1
            ? t('settings.mcpServers.found.moved', 'Moved {{name}} to Orca', {
                name: mcpServerTitle(servers[0]?.name ?? '')
              })
            : t('settings.mcpServers.found.movedMany', 'Moved {{count}} servers to Orca', {
                count: imported,
                defaultValue_one: 'Moved {{count}} server to Orca'
              })
      await showMcpServerChangeToast(target, title)
    })()
      .catch((caught: unknown) => {
        const reason = botToolErrorMessage(caught)
        if (imported > 0) {
          toast.error(
            t(
              'settings.mcpServers.found.movedPartial',
              'Moved {{moved}} of {{total}} servers before an error: {{reason}}',
              { moved: imported, total: servers.length, reason }
            )
          )
        } else {
          toast.error(reason)
        }
      })
      .finally(() => {
        if (mountedRef.current) {
          setMoving((current) => new Set([...current].filter((key) => !keys.includes(key))))
        }
      })
  }
  const move = async (servers: readonly DiscoveredMcpServer[]): Promise<void> => {
    const one = servers.length === 1 ? servers[0] : undefined
    const agentNames = mcpAgentNames(
      [...new Set(servers.flatMap((server) => mcpMoveRemovesFrom(server)))],
      locale
    )
    const ok = await confirm({
      title: one
        ? t('settings.mcpServers.move.title', 'Move {{name}} to Orca?', {
            name: mcpServerTitle(one.name)
          })
        : t('settings.mcpServers.move.allTitle', 'Move {{count}} servers to Orca?', {
            count: servers.length,
            defaultValue_one: 'Move {{count}} server to Orca?'
          }),
      description: one
        ? t(
            'settings.mcpServers.move.line',
            'Orca uses a new or existing entry on this host’s MCP server list. It tries to remove eligible copies from the settings for {{agents}}. Before removing entries from a settings file, Orca backs up that file.',
            { agents: agentNames }
          )
        : t(
            'settings.mcpServers.move.allLine',
            'Orca moves servers one at a time, stopping if one fails. For each server it reaches, it uses a new or existing entry on this host’s MCP server list and tries to remove eligible copies from the settings for {{agents}}. Before removing entries from a settings file, Orca backs up that file.',
            { agents: agentNames }
          ),
      confirmLabel: t('settings.mcpServers.move.confirm', 'Move')
    })
    if (ok) {
      runImport(servers, 'move')
    }
  }
  return { moving, move, runImport }
}
