// Inline read-only Connectivity Test control & live scrubbed status banner for PelagoCredentialVaultForm (R2-1).
import { useState } from 'react'
import { AlertCircle, CheckCircle2, Loader2, PlugZap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  isOAuth2VaultAuthScheme,
  matchesVaultAllowedHost
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import type {
  PelagoVaultTestConnectivityInput,
  PelagoVaultTestConnectivityResult
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import { testPelagoVaultConnectivity } from './pelago-credential-vault-client'
import { formatPelagoVaultError } from './pelago-credential-vault-errors'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export type VaultProbeConfig = {
  probeUrl: string
  probeMethod: 'GET' | 'HEAD' | 'POST'
  probeHeaders?: Record<string, string>
  probeBody?: string
}

export function PelagoCredentialVaultTestSection({
  entryId,
  loginIdentifier,
  secretValue,
  secondarySecret,
  secretRevision = 0,
  secondaryRevision = 0,
  clearSecret,
  clearSecondary,
  proxyPayload,
  proxyReady,
  saving,
  probe,
  target,
  onProbeUrlChange
}: {
  entryId?: string
  loginIdentifier: string
  secretValue: string
  secondarySecret: string
  secretRevision?: number
  secondaryRevision?: number
  clearSecret: boolean
  clearSecondary: boolean
  proxyPayload: PelagoVaultTestConnectivityInput['proxy'] | null
  proxyReady: boolean
  saving: boolean
  probe: VaultProbeConfig
  target?: ZtcSharedRuntimeTarget
  onProbeUrlChange: (url: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [testing, setTesting] = useState(false)
  const [resultState, setResultState] = useState<{
    signature: string
    result: PelagoVaultTestConnectivityResult
  } | null>(null)

  const currentSignature = JSON.stringify({
    entryId: entryId ?? '',
    loginIdentifier,
    secretRevision,
    secondaryRevision,
    clearSecret,
    clearSecondary,
    proxy: proxyPayload,
    probeUrl: probe.probeUrl.trim(),
    probeMethod: probe.probeMethod,
    probeHeaders: probe.probeHeaders ?? null,
    probeBody: probe.probeBody ?? null
  })
  const activeResult = resultState?.signature === currentSignature ? resultState.result : null
  const isOAuth = Boolean(proxyPayload?.authScheme && isOAuth2VaultAuthScheme(proxyPayload.authScheme))
  const trimmedProbeUrl = probe.probeUrl.trim()
  const probeUrlState: 'ok' | 'missing' | 'invalid_url' | 'out_of_scope' = (() => {
    if (!trimmedProbeUrl) {
      return isOAuth ? 'ok' : 'missing'
    }
    try {
      const parsed = new URL(trimmedProbeUrl)
      if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
        return 'invalid_url'
      }
      if (
        proxyPayload?.allowedHosts?.length &&
        !matchesVaultAllowedHost(parsed, proxyPayload.allowedHosts, proxyPayload.allowPrivateNetwork === true)
      ) {
        return 'out_of_scope'
      }
      return 'ok'
    } catch {
      return 'invalid_url'
    }
  })()
  const probeUrlInvalid = probeUrlState !== 'ok'

  const handleTest = async () => {
    if (!proxyPayload || !proxyReady || probeUrlInvalid || testing || saving) {
      return
    }
    const sig = currentSignature
    setTesting(true)
    await runWithFinally(
      async () => {
        try {
          const res = await testPelagoVaultConnectivity(
            {
              ...(entryId ? { entryId } : {}),
              ...(trimmedProbeUrl ? { testUrl: trimmedProbeUrl } : {}),
              method: probe.probeMethod,
              ...(probe.probeHeaders ? { headers: probe.probeHeaders } : {}),
              ...(probe.probeMethod === 'POST' && probe.probeBody ? { body: probe.probeBody } : {}),
              ...(loginIdentifier.trim() ? { loginIdentifier: loginIdentifier.trim() } : {}),
              proxy: proxyPayload,
              ...(clearSecret ? { secretValue: null } : secretValue.length > 0 ? { secretValue } : {}),
              ...(clearSecondary
                ? { secondarySecret: null }
                : secondarySecret.length > 0
                  ? { secondarySecret }
                  : {})
            },
            target
          )
          const normalizedRes: PelagoVaultTestConnectivityResult = res.error
            ? { ...res, error: formatPelagoVaultError(res.error, t, res.error) }
            : res
          setResultState({ signature: sig, result: normalizedRes })
        } catch (err) {
          setResultState({
            signature: sig,
            result: {
              ok: false,
              status: null,
              latencyMs: 0,
              error: formatPelagoVaultError(
                err,
                t,
                t('pelago.vault.testFailedFallback', 'Connectivity test failed.')
              )
            }
          })
        }
      },
      () => setTesting(false)
    )
  }

  return (
    <div className="flex flex-col gap-2 border-t border-border/50 pt-2.5">
      <div className="flex flex-col gap-1">
        <Label htmlFor="vault-probe-url">
          {isOAuth
            ? t('pelago.vault.probeUrlOAuthLabel', 'Read-only Probe URL (optional — leave blank to test OAuth2 token exchange only)')
            : t('pelago.vault.probeUrlLabel', 'Read-only Connectivity Test URL')}
        </Label>
        <div className="flex items-center gap-1.5">
          <Input
            id="vault-probe-url"
            variant="code"
            density="compact"
            maxLength={512}
            aria-invalid={Boolean(trimmedProbeUrl) && probeUrlInvalid}
            value={probe.probeUrl}
            onChange={(e) => onProbeUrlChange(e.target.value)}
            placeholder={
              isOAuth
                ? 'https://open.feishu.cn/open-apis/bot/v3/info'
                : 'https://api.github.com/user'
            }
          />
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="shrink-0"
            disabled={testing || saving || !proxyReady || probeUrlInvalid}
            onClick={() => void handleTest()}
          >
            {testing ? (
              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <PlugZap className="size-3" aria-hidden />
            )}
            <span>
              {testing
                ? t('pelago.vault.testingBtn', 'Testing…')
                : t('pelago.vault.testBtn', 'Test Connectivity')}
            </span>
          </Button>
        </div>
        {probeUrlState === 'invalid_url' ? (
          <p className="text-3xs text-destructive">
            {t('pelago.vault.probeUrlInvalidError', 'Enter a valid HTTPS probe URL without embedded credentials.')}
          </p>
        ) : probeUrlState === 'out_of_scope' ? (
          <p className="text-3xs text-destructive">
            {t('pelago.vault.probeUrlOutOfScopeError', 'Probe URL host and protocol must match Bound Allowed Hosts above.')}
          </p>
        ) : (
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.vault.testHint',
              'Runs a read-only host probe directly from Pelago and returns only status, latency, and a scrubbed summary (never plaintext secrets).'
            )}
          </p>
        )}
      </div>

      {activeResult ? (
        <div
          role="status"
          className={cn(
            'flex min-w-0 flex-col gap-1 rounded-md border px-2.5 py-2 text-3xs',
            activeResult.ok
              ? 'border-status-success-border bg-status-success-background text-status-success'
              : 'border-destructive/30 bg-destructive/10 text-destructive'
          )}
        >
          <div className="flex flex-wrap items-center gap-1.5 font-medium">
            {activeResult.ok ? (
              <CheckCircle2 className="size-3.5 shrink-0" aria-hidden />
            ) : (
              <AlertCircle className="size-3.5 shrink-0" aria-hidden />
            )}
            <span>
              {activeResult.ok
                ? t('pelago.vault.testSuccessTitle', 'Connection verified · HTTP {{status}} · {{ms}}ms', {
                    status: activeResult.status ?? 200,
                    ms: activeResult.latencyMs
                  })
                : t('pelago.vault.testFailTitle', 'Connection check failed ({{ms}}ms)', {
                    ms: activeResult.latencyMs
                  })}
            </span>
            {activeResult.tokenExchangeOk ? (
              <span>
                ·{' '}
                {t('pelago.vault.testOAuthOk', 'OAuth2 token acquired (TTL {{sec}}s)', {
                  sec: activeResult.tokenExpiresInSec ?? 3600
                })}
              </span>
            ) : null}
            {activeResult.redirectCount && activeResult.redirectCount > 0 ? (
              <span>
                ·{' '}
                {t('pelago.vault.testRedirects', '{{count}} safe redirect(s)', {
                  count: activeResult.redirectCount
                })}
              </span>
            ) : null}
          </div>
          {activeResult.ok && activeResult.snippet ? (
            <p className="break-all font-mono text-3xs text-foreground/80">
              {activeResult.snippet}
            </p>
          ) : null}
          {!activeResult.ok && activeResult.error ? (
            <p className="break-words">{activeResult.error}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
