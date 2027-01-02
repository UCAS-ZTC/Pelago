// Tools that were set up in other AI programs: one line under the list, and a window in which they are taken over.
import { useState } from 'react'
import { mcpAgentNames } from '@/components/settings/mcp-servers/mcp-server-words'
import { McpDiscoveredRow } from '@/components/settings/mcp-servers/McpServerRows'
import { useMcpFoundServers } from '@/components/settings/mcp-servers/use-mcp-found-servers'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import {
  mcpMoveRemovesFrom,
  type DiscoveredMcpServer
} from '../../../../shared/mcp-servers/mcp-servers'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

export function FoundTools({
  target,
  found,
  isOwn
}: {
  target: RuntimeClientTarget
  found: readonly DiscoveredMcpServer[]
  /** Its files can be opened from here. */
  isOwn: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [isOpen, setIsOpen] = useState(false)
  const { moving, move, runImport } = useMcpFoundServers(target)
  if (found.length === 0) {
    return null
  }
  const movable = found.filter((server) => server.movable && mcpMoveRemovesFrom(server).length > 0)
  const title = t('settings.mcpServers.found.title', 'Found in other AI tools')
  return (
    <>
      <p className="flex flex-wrap items-center gap-x-4 text-[13px] text-muted-foreground">
        {t('pelago.tools.found.line', '{{count}} more in {{programs}}', {
          count: found.length,
          programs: mcpAgentNames([...new Set(found.flatMap(({ agents }) => agents))], locale)
        })}
        <Button type="button" variant="link" size="inline" onClick={() => setIsOpen(true)}>
          {t('pelago.tools.found.show', 'Show')}
        </Button>
      </p>
      <Dialog open={isOpen} onOpenChange={setIsOpen}>
        <DialogContent
          showCloseButton
          aria-describedby={undefined}
          className="flex max-h-[calc(100dvh-4rem)] flex-col overflow-hidden sm:max-w-xl"
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <div className="scrollbar-sleek -mx-1 min-h-0 flex-1 divide-y divide-border/70 overflow-y-auto px-1">
            {found.map((server) => (
              <McpDiscoveredRow
                key={server.key}
                server={server}
                busy={moving.has(server.key)}
                onMove={() => void move([server])}
                onCopy={() => runImport([server], 'copy')}
                onOpenFile={
                  isOwn
                    ? (path) => void window.api.shell.openFilePath(path, getRuntimeTargetHostId(target))
                    : undefined
                }
              />
            ))}
          </div>
          {movable.length > 1 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="self-end"
              disabled={moving.size > 0}
              onClick={() => void move(movable)}
            >
              {t('settings.mcpServers.found.moveAll', 'Move all to Orca')}
            </Button>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}
