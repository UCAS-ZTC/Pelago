// Top overview & P3-3 capability/durability status banner for PelagoImBridgePanel.
import {
  CheckCircle2,
  Database,
  FileUp,
  ListChecks,
  Mic,
  RefreshCw,
  ShieldCheck,
  Terminal
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ImBridgeSnapshot } from '../../../../shared/im-bridge/im-bridge-schemas'

const SLASH_COMMAND_PILLS = [
  '/status',
  '/briefing',
  '/approvals',
  '/pipeline',
  '/to <bot>',
  '/stop',
  '/model',
  '/help'
] as const

export function PelagoImBridgeOverviewCard({
  snapshot,
  loading,
  offline,
  onRefresh
}: {
  snapshot: ImBridgeSnapshot | null
  loading: boolean
  offline: boolean
  onRefresh: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="pelago-surface-card flex min-w-0 flex-col gap-2.5 rounded-xl border border-border bg-card p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ShieldCheck className="size-4 shrink-0 text-status-success" aria-hidden />
          <span className="text-xs font-semibold text-foreground">
            {t('pelago.imBridge.overview.title', 'Control Pelago from Chat Apps (IM)')}
          </span>
          {snapshot ? (
            <Badge variant={snapshot.vaultProtected ? 'outline' : 'destructive'}>
              {snapshot.vaultProtected
                ? t('pelago.imBridge.overview.vaultSealed', 'OS Encrypted')
                : t('pelago.imBridge.overview.vaultPlaintext', 'OS encryption off')}
            </Badge>
          ) : null}
          {snapshot?.durableStoreReady ? (
            <Badge variant="secondary">
              <Database className="size-3 shrink-0 text-primary" aria-hidden />
              <span>{t('pelago.imBridge.overview.durableQueue', 'Restart-Safe')}</span>
            </Badge>
          ) : null}
        </div>
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={loading || offline}
          onClick={onRefresh}
        >
          <RefreshCw className="size-3.5" aria-hidden />
          <span>{t('pelago.imBridge.common.refresh', 'Refresh')}</span>
        </Button>
      </div>

      <p className="max-w-[74ch] text-2xs leading-relaxed text-muted-foreground">
        {t(
          'pelago.imBridge.overview.desc',
          'Connect Feishu or Telegram to manage your Pelago team from 1-on-1 direct chat—send images and documents both ways, approve tasks, receive daily briefings, and never lose long-task progress on restart.'
        )}
      </p>

      <div className="flex flex-wrap items-center gap-1.5">
        <Badge variant="outline">
          <FileUp className="size-3 shrink-0 text-primary" aria-hidden />
          <span>
            {t('pelago.imBridge.overview.capAttachments', 'Image, PDF & Office Files')}
          </span>
        </Badge>
        <Badge variant="outline">
          <CheckCircle2 className="size-3 shrink-0 text-status-success" aria-hidden />
          <span>
            {t('pelago.imBridge.overview.capDurable', 'Restart-Safe Long Tasks')}
          </span>
        </Badge>
        <Badge variant="outline">
          <ListChecks className="size-3 shrink-0 text-primary" aria-hidden />
          <span>
            {t('pelago.imBridge.overview.capInteractive', 'Questions & Approvals')}
          </span>
        </Badge>
        <Badge variant="outline">
          <Mic className="size-3 shrink-0 text-primary" aria-hidden />
          <span>{t('pelago.imBridge.overview.capVoice', 'Mobile Voice Commands')}</span>
        </Badge>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <Terminal className="size-3 shrink-0 text-muted-foreground" aria-hidden />
        <span className="text-3xs text-muted-foreground">
          {t('pelago.imBridge.overview.commandsLabel', 'Chat commands:')}
        </span>
        {SLASH_COMMAND_PILLS.map((cmd) => (
          <code
            key={cmd}
            className="rounded-md border border-border/80 bg-muted/40 px-1.5 py-0.5 font-mono text-3xs text-foreground"
          >
            {cmd}
          </code>
        ))}
      </div>
    </div>
  )
}
