// Live Feishu/Telegram protocol diagnostics & Telegram command menu sync status card.
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CircleMinus,
  ExternalLink,
  XCircle
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLinkFromAnchor } from '@/lib/browser/navigation/app-http-link-open'
import { formatPelagoUiError } from '@/lib/pelago-user-error'
import type {
  ImBridgeChannelId,
  ImChannelDiagnosticReport,
  ImDiagnosticCheckStatus,
  TelegramCommandSyncStatus
} from '../../../../shared/im-bridge/im-bridge-schemas'

function isSafeFeishuConsoleUrl(url?: string): boolean {
  if (!url) {
    return false
  }
  try {
    const parsed = new URL(url)
    return (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      (parsed.hostname === 'open.feishu.cn' || parsed.hostname === 'open.larksuite.com')
    )
  } catch {
    return false
  }
}

function DiagnosticStatusIcon({ status }: { status: ImDiagnosticCheckStatus }): React.JSX.Element {
  if (status === 'pass') {
    return <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-status-success" aria-hidden />
  }
  if (status === 'fail') {
    return <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
  }
  if (status === 'warn') {
    return (
      <AlertTriangle
        className="mt-0.5 size-3.5 shrink-0 text-[var(--status-warning-foreground)]"
        aria-hidden
      />
    )
  }
  return <CircleMinus className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
}

export function PelagoImDiagnosticReportCard({
  channel,
  report,
  running,
  disabled,
  canRun,
  disabledReason,
  commandSync,
  onRun
}: {
  channel: ImBridgeChannelId
  report: ImChannelDiagnosticReport | null
  running: boolean
  disabled: boolean
  canRun: boolean
  disabledReason?: string
  commandSync?: TelegramCommandSyncStatus
  onRun: () => void
}): React.JSX.Element {
  const t = useTranslate()

  const localizedCheckLabel = (id: string, fallback: string): string => {
    const keyMap: Record<string, string> = {
      credentials: 'pelago.imBridge.diagnostics.checkCredentials',
      bot_capability: 'pelago.imBridge.diagnostics.checkBotCapability',
      im_scopes: 'pelago.imBridge.diagnostics.checkImScopes',
      ws_long_connection: 'pelago.imBridge.diagnostics.checkWsConnection',
      owner_pairing: 'pelago.imBridge.diagnostics.checkOwnerPairing',
      bot_token: 'pelago.imBridge.diagnostics.checkBotToken',
      webhook_conflict: 'pelago.imBridge.diagnostics.checkWebhook',
      commands_sync: 'pelago.imBridge.diagnostics.checkCommandsSync'
    }
    const key = keyMap[id]
    return key ? t(key, fallback) : fallback
  }

  const runBtnDisabled = disabled || running || !canRun
  const runButton = (
    <Button
      type="button"
      size="xs"
      variant="outline"
      disabled={runBtnDisabled}
      aria-busy={running}
      onClick={onRun}
    >
      {running ? (
        <LoadingSpinner className="size-3.5" />
      ) : (
        <Activity className="size-3.5" aria-hidden />
      )}
      <span>
        {running
          ? t('pelago.imBridge.diagnostics.running', 'Checking…')
          : t('pelago.imBridge.diagnostics.runBtn', 'Run diagnostics')}
      </span>
    </Button>
  )

  const preferredConsoleUrl =
    report?.checks.find((c) => c.status === 'fail' && isSafeFeishuConsoleUrl(c.actionUrl))
      ?.actionUrl ?? (isSafeFeishuConsoleUrl(report?.consoleUrl) ? report?.consoleUrl : undefined)

  return (
    <div
      data-pelago-im-diagnostics={channel}
      className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-muted/20 p-3"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Activity className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="text-xs font-medium text-foreground">
            {t('pelago.imBridge.diagnostics.title', 'Protocol & permission diagnostics')}
          </span>
          {channel === 'telegram' && commandSync?.syncedCount ? (
            <Badge variant="outline">
              {t('pelago.imBridge.telegram.commandsSyncedBadge', '{{count}} commands synced', {
                count: commandSync.syncedCount
              })}
            </Badge>
          ) : null}
          {channel === 'telegram' && commandSync?.lastError ? (
            <Badge variant="destructive">
              {t('pelago.imBridge.telegram.commandsSyncFailedBadge', 'Menu sync failed')}
            </Badge>
          ) : null}
        </div>
        {runBtnDisabled && !running && disabledReason ? (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex" title={disabledReason}>
                  {runButton}
                </span>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {disabledReason}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : (
          runButton
        )}
      </div>

      {report ? (
        <div className="flex min-w-0 flex-col gap-2">
          <div
            role="status"
            aria-live="polite"
            className={`flex min-w-0 items-start gap-2 rounded-md border px-2.5 py-2 text-2xs ${
              report.ok
                ? 'border-border bg-card text-foreground'
                : 'border-destructive/40 bg-card text-destructive'
            }`}
          >
            <DiagnosticStatusIcon status={report.ok ? 'pass' : 'fail'} />
            <span className="min-w-0 flex-1 break-words font-medium">
              {report.ok ? report.summary : formatPelagoUiError(report.summary, t)}
            </span>
          </div>

          <ul className="flex min-w-0 flex-col gap-1.5">
            {report.checks.map((item) => (
              <li
                key={item.id}
                className="flex min-w-0 items-start gap-2 rounded-md border border-border/60 bg-card/70 px-2.5 py-1.5 text-2xs"
              >
                <DiagnosticStatusIcon status={item.status} />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="font-medium text-foreground">
                    {localizedCheckLabel(item.id, item.label)}
                  </div>
                  {item.detail ? (
                    <div className="break-words text-3xs leading-relaxed text-muted-foreground">
                      {item.status === 'fail' ? formatPelagoUiError(item.detail, t) : item.detail}
                    </div>
                  ) : null}
                  {item.missingScopes && item.missingScopes.length > 0 ? (
                    <div className="flex min-w-0 flex-wrap gap-1 pt-1">
                      {item.missingScopes.map((scope) => (
                        <code
                          key={scope}
                          className="max-w-full break-all rounded border border-destructive/30 bg-destructive/10 px-1.5 py-0.5 font-mono text-3xs text-destructive"
                        >
                          {scope}
                        </code>
                      ))}
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>

          {channel === 'feishu' &&
          preferredConsoleUrl &&
          (!report.ok || (report.missingScopes && report.missingScopes.length > 0)) ? (
            <div className="flex items-center justify-end">
              <a
                href={preferredConsoleUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={openAppHttpLinkFromAnchor}
                className="inline-flex items-center gap-1 rounded-sm text-2xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span>
                  {t(
                    'pelago.imBridge.diagnostics.openFeishuConsole',
                    'Open Feishu Console permissions'
                  )}
                </span>
                <ExternalLink className="size-3" aria-hidden />
              </a>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="text-3xs leading-relaxed text-muted-foreground">
          {channel === 'feishu'
            ? t(
                'pelago.imBridge.diagnostics.feishuIdleHint',
                'Verifies App credentials, Bot capability, required IM scopes, and WebSocket long-connection readiness.'
              )
            : t(
                'pelago.imBridge.diagnostics.telegramIdleHint',
                'Verifies Bot token, active webhook conflicts, and slash command menu synchronization.'
              )}
        </p>
      )}
    </div>
  )
}
