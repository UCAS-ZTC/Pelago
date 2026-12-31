// "Check connection" on the page of one tool. It says connected only after the tool answered, and why not in the words
// of the table of company tools. Where nobody could ask it, it says that.
import React from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { BotToolProblem } from '../../../../../shared/bot-tools'
import type { McpServerView } from '@/runtime/mcp-servers/mcp-servers-client'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { mcpServerStatus } from './mcp-server-words'
import { MCP_STATUS_DOT } from './McpServerRows'

/** `answered`: it was asked and did. `unknown`: the check ended without an answer or a reason. */
export type McpConnectionChecked = 'not-yet' | 'answered' | 'unknown'

export function McpConnectionCheckRow({
  server,
  hostName,
  problem,
  checked,
  checking,
  onCheck
}: {
  server: McpServerView
  hostName: string
  problem: BotToolProblem | undefined
  checked: McpConnectionChecked
  checking: boolean
  onCheck: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const status = mcpServerStatus(server, problem, hostName, t)
  const words = checking
    ? t('settings.mcpServers.checkingConnection', 'Checking connection…')
    : status
      ? status.label
      : checked === 'answered'
        ? t('settings.mcpServers.status.ready', 'Connection verified')
        : checked === 'unknown'
          ? t(
              'settings.mcpServers.status.couldNotCheck',
              'It could not be checked just now, so nobody knows whether it works.'
            )
          : t('settings.mcpServers.status.notChecked', 'Not checked yet')
  const dot = checking || !status ? null : MCP_STATUS_DOT[status.tone]
  return (
    <SettingsGroup>
      <div data-settings-row="" className="flex min-h-12 items-center gap-3 py-2">
        <span role="status" className="flex min-w-0 flex-1 items-start gap-2 text-xs text-muted-foreground">
          {checking ? <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin" /> : null}
          {dot ? <span aria-hidden className={cn('mt-1 size-1.5 shrink-0 rounded-full', dot)} /> : null}
          <span className="min-w-0 [overflow-wrap:anywhere]">{words}</span>
        </span>
        <Button variant="outline" size="sm" disabled={checking} onClick={onCheck}>
          <RefreshCw className={checking ? 'animate-spin' : undefined} />
          {t('settings.mcpServers.checkConnection', 'Check connection')}
        </Button>
      </div>
    </SettingsGroup>
  )
}
