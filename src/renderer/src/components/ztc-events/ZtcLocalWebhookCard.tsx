// Local loopback webhook configuration card (toggle, port, bearer token reveal/rotate, copy curl).
import { useState } from 'react'
import { ChevronDown, Copy, Eye, EyeOff, RotateCw, Webhook } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ZtcLocalWebhookStatus } from '../../../../shared/ztc-events/ztc-event-types'
import {
  buildLocalWebhookCurlSnippet,
  resolveWebhookCurlPlatform,
  ZTC_LOCAL_WEBHOOK_DEFAULT_PORT,
  ZTC_LOCAL_WEBHOOK_DEFAULT_TOPIC
} from './ZtcEventRulePresets'
import {
  configureZtcWebhook,
  getZtcWebhookStatus,
  type ZtcEventsRpcTarget
} from './ztc-events-client'

export function ZtcLocalWebhookCard({
  webhook,
  target,
  onChanged
}: {
  webhook: ZtcLocalWebhookStatus | null
  target?: ZtcEventsRpcTarget
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [revealedToken, setRevealedToken] = useState<string | null>(null)
  const [portDraft, setPortDraft] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState(false)

  const displayPort = portDraft ?? String(webhook?.port ?? ZTC_LOCAL_WEBHOOK_DEFAULT_PORT)
  const isWindows = resolveWebhookCurlPlatform() === 'win32'

  const applyConfig = async (
    params: { enabled: boolean; port?: number; rotateToken?: boolean },
    successMessage?: string
  ) => {
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          const res = await configureZtcWebhook(params, target)
          setRevealedToken(res.webhook.token ?? null)
          setPortDraft(null)
          await onChanged()
          if (successMessage) {
            toast.success(successMessage)
          }
        } catch (err) {
          setExpanded(true)
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.events.webhook.updateFailed', 'Could not change the receiving settings.')
          )
        }
      },
      () => setBusy(false)
    )
  }

  const handleApplyPort = async () => {
    const trimmed = displayPort.trim()
    if (!/^\d+$/.test(trimmed)) {
      toast.error(
        t('ztc.events.webhook.invalidPortInt', 'Port must be an integer between 0 and 65535.')
      )
      return
    }
    const parsed = Number.parseInt(trimmed, 10)
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 65_535) {
      toast.error(t('ztc.events.webhook.invalidPortRange', 'Port must be between 0 and 65535.'))
      return
    }
    await applyConfig(
      { enabled: webhook?.enabled === true, port: parsed },
      t('ztc.events.webhook.portSaved', 'Port changed to {{port}}.', { port: parsed })
    )
  }

  const handleRevealToken = async () => {
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          const res = await getZtcWebhookStatus(true, target)
          setRevealedToken(res.webhook.token ?? null)
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.events.webhook.revealFailed', 'Could not show the access key.')
          )
        }
      },
      () => setBusy(false)
    )
  }

  const handleCopyToken = async () => {
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          let token = revealedToken
          if (!token) {
            const res = await getZtcWebhookStatus(true, target)
            token = res.webhook.token ?? null
          }
          if (!token) {
            throw new Error(
              t('ztc.events.webhook.tokenUnavailable', 'There is no access key yet.')
            )
          }
          await navigator.clipboard.writeText(token)
          toast.success(
            t('ztc.events.webhook.tokenCopied', 'Access key copied.')
          )
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.events.webhook.copyTokenFailed', 'Could not copy the access key.')
          )
        }
      },
      () => setBusy(false)
    )
  }

  const handleCopySnippet = async (format: 'powershell' | 'curl') => {
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          let token = revealedToken
          let baseUrl = webhook?.url
          if (!token || !baseUrl) {
            const res = await getZtcWebhookStatus(true, target)
            token = res.webhook.token ?? null
            baseUrl =
              res.webhook.url ??
              `http://127.0.0.1:${res.webhook.port ?? ZTC_LOCAL_WEBHOOK_DEFAULT_PORT}/events/<topic>`
            if (token) {
              setRevealedToken(token)
            }
          }
          const endpoint = (
            baseUrl ?? `http://127.0.0.1:${ZTC_LOCAL_WEBHOOK_DEFAULT_PORT}/events/<topic>`
          ).replace('<topic>', ZTC_LOCAL_WEBHOOK_DEFAULT_TOPIC)
          const snippet = buildLocalWebhookCurlSnippet({
            endpoint,
            token,
            body: { ok: true, source: 'local' },
            platform: format === 'powershell' ? 'win32' : 'linux'
          })
          await navigator.clipboard.writeText(snippet)
          toast.success(
            format === 'powershell'
              ? t('ztc.events.webhook.powershellCopied', 'Example PowerShell command copied.')
              : t('ztc.events.webhook.curlCopied', 'Example curl command copied.')
          )
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.events.webhook.copyFailed', 'Could not copy the example command.')
          )
        }
      },
      () => setBusy(false)
    )
  }

  const isEnabled = webhook?.enabled === true

  return (
    <section
      data-pelago-local-webhook-card=""
      className="pelago-surface-card rounded-xl border border-border bg-card p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <div
            className={cn(
              'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border transition-colors',
              webhook?.listening
                ? 'border-primary/20 bg-primary/10 text-primary'
                : 'border-border/80 bg-muted/45 text-muted-foreground'
            )}
          >
            <Webhook className="size-4" aria-hidden />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-xs font-semibold text-foreground">
                {t('ztc.events.webhook.title', 'Receive notices from other programs (webhook)')}
              </h3>
              <Badge variant={webhook?.listening ? 'success' : 'outline'}>
                <span>
                  {webhook?.listening
                    ? t('ztc.events.webhook.listening', 'On · port {{port}}', {
                        port: webhook.port
                      })
                    : t('ztc.events.webhook.stopped', 'Off')}
                </span>
              </Badge>
            </div>
            <p className="max-w-[68ch] text-2xs leading-relaxed text-muted-foreground">
              {t(
                'ztc.events.webhook.desc',
                'When on, scripts and programs on your computer can send results to Pelago and start the rules above. Only this computer can send, and nothing goes through a cloud.'
              )}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!isEnabled ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-expanded={expanded}
              onClick={() => setExpanded((prev) => !prev)}
            >
              <span>{t('ztc.events.webhook.port', 'Port')}</span>
              <ChevronDown
                className={cn(
                  'size-3 transition-transform motion-reduce:transition-none',
                  expanded && 'rotate-180'
                )}
                aria-hidden
              />
            </Button>
          ) : null}
          <Switch
            checked={isEnabled}
            disabled={busy}
            onCheckedChange={(checked) => void applyConfig({ enabled: checked })}
            aria-label={t('ztc.events.webhook.toggleAria', 'Turn receiving notices from other programs on or off')}
          />
        </div>
      </div>

      {isEnabled || expanded ? (
        <div className="mt-3.5 flex flex-col gap-3 border-t border-border/70 pt-3.5 text-xs animate-in fade-in-0 slide-in-from-top-1 duration-150 motion-reduce:animate-none">
          <div className="flex flex-wrap items-center gap-1.5">
            <label htmlFor="ztc-webhook-port" className="shrink-0 text-muted-foreground">
              {t('ztc.events.webhook.port', 'Port')}
            </label>
            <Input
              id="ztc-webhook-port"
              density="compact"
              type="number"
              min={0}
              max={65535}
              value={displayPort}
              onChange={(e) => setPortDraft(e.target.value)}
              className="w-24"
            />
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={busy || portDraft === null}
              onClick={() => void handleApplyPort()}
            >
              {t('ztc.events.webhook.apply', 'Apply')}
            </Button>
          </div>

          {webhook?.url ? (
            <div className="pelago-inset-well rounded-lg border border-border/70 bg-muted/30 px-2.5 py-2 font-mono text-2xs break-all text-foreground">
              {webhook.url}
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted-foreground">
                {t('ztc.events.webhook.token', 'Access key')}
              </span>
              {!revealedToken ? (
                <code className="max-w-44 truncate text-2xs text-foreground">
                  {webhook?.tokenPreview ?? '—'}
                </code>
              ) : null}
            </div>
            {revealedToken ? (
              <code
                data-testid="ztc-webhook-revealed-token"
                className="pelago-inset-well rounded-lg border border-border/70 bg-muted/30 px-2.5 py-2 font-mono text-2xs break-all select-all text-foreground"
              >
                {revealedToken}
              </code>
            ) : null}
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  if (revealedToken) {
                    setRevealedToken(null)
                  } else {
                    void handleRevealToken()
                  }
                }}
              >
                {revealedToken ? (
                  <EyeOff className="size-3" aria-hidden />
                ) : (
                  <Eye className="size-3" aria-hidden />
                )}
                <span>
                  {revealedToken
                    ? t('ztc.events.webhook.hide', 'Hide')
                    : t('ztc.events.webhook.reveal', 'Reveal')}
                </span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void handleCopyToken()}
              >
                <Copy className="size-3" aria-hidden />
                <span>{t('ztc.events.webhook.copyToken', 'Copy access key')}</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void applyConfig(
                    { enabled: isEnabled, rotateToken: true },
                    t('ztc.events.webhook.tokenRotated', 'The access key was replaced. Update it in your scripts too.')
                  )
                }
              >
                <RotateCw className="size-3" aria-hidden />
                <span>{t('ztc.events.webhook.rotate', 'Replace key')}</span>
              </Button>
              {isWindows ? (
                <>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void handleCopySnippet('powershell')}
                  >
                    <Copy className="size-3" aria-hidden />
                    <span>{t('ztc.events.webhook.copyPowerShell', 'Copy PowerShell command')}</span>
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void handleCopySnippet('curl')}
                  >
                    <Copy className="size-3" aria-hidden />
                    <span>{t('ztc.events.webhook.copyCurl', 'Copy curl command')}</span>
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void handleCopySnippet('curl')}
                >
                  <Copy className="size-3" aria-hidden />
                  <span>{t('ztc.events.webhook.copyCurl', 'Copy curl command')}</span>
                </Button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  )
}
