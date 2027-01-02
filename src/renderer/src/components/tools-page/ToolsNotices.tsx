// What stands above the list when part of it is missing or cannot be trusted: one short line each, never in place of
// the rows that are there.
import { RefreshCw } from 'lucide-react'
import { formatPelagoVaultUnavailableReason } from '@/components/settings/bots/ztc-shared/pelago-credential-vault-errors'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { unreadToolsWords } from '@/lib/company-tool/company-tool-state-words'
import type { ToolsList } from './use-tools-list'

type Notice = { key: string; words: string; isError?: boolean; action?: { label: string; run: () => void } }

export function ToolsNotices({
  list,
  hostName,
  isOffline
}: {
  list: ToolsList
  hostName: string
  isOffline: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const { tools, vault, servers, support, online, isOwn } = list
  const retry = t('pelago.common.retry', 'Retry')
  const notices: Notice[] = []
  if (isOffline) {
    notices.push({
      key: 'offline',
      words: t('pelago.tools.notice.offline', 'No internet connection. The states below are the last known ones.')
    })
  }
  if (!isOwn && support.status === 'unreachable') {
    notices.push({
      key: 'host',
      words: t(
        'settings.mcpServers.unreachable',
        'Can’t reach {{host}}. Check that it’s online and connected, then try again.',
        { host: hostName }
      ),
      isError: true,
      action: { label: retry, run: support.retry }
    })
  } else if (!isOwn && support.status === 'unsupported') {
    notices.push({
      key: 'host',
      words: t('settings.mcpServers.unsupported', 'Connected tools (MCP) are not available on {{host}}.', {
        host: hostName
      })
    })
  } else if (servers.error && (!isOwn || !tools.unread.includes('tool_servers'))) {
    notices.push({
      key: 'servers',
      words: `${t('pelago.tools.unread.services', 'Tool services could not be read.')} ${servers.error}`,
      isError: true,
      action: { label: retry, run: () => void list.reload() }
    })
  }
  if (!isOwn) {
    notices.push({
      key: 'own-only',
      words: t('pelago.tools.notice.ownOnly', 'Web services and servers are kept on this computer only, and are not shown here.')
    })
  }
  if (isOwn && vault.read && !vault.isSealed) {
    notices.push({
      key: 'locked',
      words: `${t('pelago.vault.unavailableTitle', 'OS encryption is unavailable — Vault locked')}. ${formatPelagoVaultUnavailableReason(vault.read, t)}`,
      isError: true
    })
  }
  if (isOwn && vault.error) {
    notices.push({
      key: 'vault',
      words: vault.error,
      isError: true,
      action: { label: retry, run: () => void list.reload() }
    })
  }
  if (isOwn && (tools.failed || tools.unread.length > 0)) {
    notices.push({
      key: 'tools',
      words: tools.failed
        ? t('pelago.companyTool.table.failed', 'The list of tools could not be read.')
        : unreadToolsWords(tools.unread, t),
      isError: true,
      action: { label: retry, run: () => void list.reload() }
    })
  }
  if (online.isCodeUnasked) {
    notices.push({
      key: 'online',
      words: t('pelago.tools.notice.codeUnasked', 'GitHub, GitLab and the other code services were not checked yet.'),
      action: { label: t('pelago.tools.notice.check', 'Check'), run: online.checkCode }
    })
  }
  if (notices.length === 0) {
    return null
  }
  return (
    <ul className="flex flex-col gap-1.5 text-[13px]">
      {notices.map(({ key, words, isError, action }) => (
        <li
          key={key}
          role={isError ? 'alert' : 'status'}
          className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1"
        >
          <span className={isError ? 'text-destructive' : 'text-muted-foreground'}>{words}</span>
          {action ? (
            <Button type="button" variant="link" size="inline" onClick={action.run}>
              {isError ? <RefreshCw aria-hidden /> : null}
              {action.label}
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  )
}
