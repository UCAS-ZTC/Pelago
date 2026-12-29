// Email Draft-Only Raw-Material Inbox card (HARD structural send gate: AI can only create drafts).
import { useState } from 'react'
import { Lock, Mail, Save } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type {
  EmailDraftChannelStoredConfig,
  ExtendedChannelRuntimeStatus
} from '../../../../shared/im-bridge/im-bridge-extended-schemas'
import type { ImBridgeChannelPublicConfig } from '../../../../shared/im-bridge/im-bridge-schemas'
import { PelagoImStatusBadge } from './PelagoImStatusBadge'

export function PelagoImEmailDraftCard({
  config,
  status,
  busy,
  offline = false,
  onSave
}: {
  config: ImBridgeChannelPublicConfig<EmailDraftChannelStoredConfig>
  status: ExtendedChannelRuntimeStatus
  busy: boolean
  offline?: boolean
  onSave: (patch: {
    enabled?: boolean
    imapHost?: string
    imapPort?: number
    username?: string
    password?: string | null
  }) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [imapHost, setImapHost] = useState<string | null>(null)
  const [imapPort, setImapPort] = useState<string | null>(null)
  const [username, setUsername] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const disabled = busy || offline

  const effHost = imapHost ?? config.imapHost
  const effPort = imapPort ?? String(config.imapPort)
  const effUser = username ?? config.username
  const credentialsReady =
    Boolean(effHost.trim()) &&
    Boolean(effUser.trim()) &&
    (config.hasSecret || Boolean(password.trim()))
  const isDirty =
    effHost.trim() !== config.imapHost ||
    effPort.trim() !== String(config.imapPort) ||
    effUser.trim() !== config.username ||
    Boolean(password.trim())

  const handleSave = () => {
    const parsedPort = Number.parseInt(effPort, 10)
    onSave({
      imapHost: effHost.trim(),
      imapPort: Number.isFinite(parsedPort) && parsedPort >= 1 && parsedPort <= 65535 ? parsedPort : 993,
      username: effUser.trim(),
      ...(password.trim() ? { password: password.trim() } : {})
    })
    setImapHost(null)
    setImapPort(null)
    setUsername(null)
    setPassword('')
  }

  return (
    <section
      data-pelago-im-card="email-draft"
      className="pelago-surface-card flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Mail className="size-4 shrink-0 text-foreground" aria-hidden />
            <h3 className="text-sm font-semibold text-foreground">
              {t('pelago.imBridge.emailDraft.title', 'Email Inbox (Draft-Only)')}
            </h3>
            <PelagoImStatusBadge state={status.state} />
          </div>
          <p className="text-2xs text-muted-foreground">
            {t(
              'pelago.imBridge.emailDraft.subtitle',
              'Reads incoming emails as reference material. Employees can ONLY write drafts for your review—automatic sending is blocked.'
            )}
          </p>
        </div>
        <Switch
          checked={config.enabled}
          disabled={disabled || (!config.enabled && !credentialsReady)}
          onCheckedChange={(enabled) => onSave({ enabled })}
          aria-label={t('pelago.imBridge.emailDraft.enableAria', 'Enable Email Draft-Only Inbox')}
        />
      </div>

      <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/25 px-3 py-2 text-2xs text-muted-foreground">
        <Lock className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
        <span>
          {t(
            'pelago.imBridge.emailDraft.hardGateNote',
            'Auto-send protection is active: AI can never send external emails on its own. Every draft passes secret leak checks and waits for your review ({{drafts}} drafts, {{inbox}} emails read).',
            { drafts: status.pendingDraftCount ?? 0, inbox: status.inboxCount ?? 0 }
          )}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="im-email-host">
            {t('pelago.imBridge.emailDraft.imapHostLabel', 'IMAP Host')}
          </label>
          <Input
            id="im-email-host"
            density="compact"
            disabled={disabled}
            value={effHost}
            onChange={(e) => setImapHost(e.target.value)}
            placeholder="imap.example.com"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="im-email-port">
            {t('pelago.imBridge.emailDraft.imapPortLabel', 'IMAP Port (TLS)')}
          </label>
          <Input
            id="im-email-port"
            density="compact"
            disabled={disabled}
            value={effPort}
            onChange={(e) => setImapPort(e.target.value)}
            placeholder="993"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="im-email-user">
            {t('pelago.imBridge.emailDraft.usernameLabel', 'Account Email / Username')}
          </label>
          <Input
            id="im-email-user"
            density="compact"
            disabled={disabled}
            value={effUser}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="founder@example.com"
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label className="text-2xs font-medium text-muted-foreground" htmlFor="im-email-pass">
            {t('pelago.imBridge.emailDraft.passwordLabel', 'App Password')}
          </label>
          <Input
            id="im-email-pass"
            density="compact"
            disabled={disabled}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={
              config.hasSecret
                ? t('pelago.imBridge.secretSavedPlaceholder', 'Saved (••••{{tail}}) — leave blank to keep', {
                    tail: config.secretTail ?? '••••'
                  })
                : t('pelago.imBridge.emailDraft.passwordPlaceholder', 'Enter IMAP app password')
            }
            autoComplete="new-password"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">
            {t('pelago.imBridge.emailDraft.draftOnlyBadge', 'Draft-Only')}
          </Badge>
          {config.hasSecret ? (
            <Badge variant="outline">
              {t('pelago.imBridge.common.vaultStored', 'Key saved encrypted')}
            </Badge>
          ) : null}
        </div>
        <Button
          type="button"
          size="xs"
          variant={isDirty ? 'default' : 'outline'}
          disabled={disabled || !isDirty}
          onClick={handleSave}
        >
          {busy ? <LoadingSpinner className="size-3.5" /> : <Save className="size-3.5" aria-hidden />}
          <span>{t('pelago.imBridge.common.saveConfig', 'Save settings')}</span>
        </Button>
      </div>
    </section>
  )
}
