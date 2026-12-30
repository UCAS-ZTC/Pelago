// "Try it once": one real request to the service with a sample the owner sees, and the answer in plain words.
import { useState } from 'react'
import { AlertCircle, CheckCircle2, Loader2, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runWithFinally } from '@/lib/run-with-finally'
import type { PelagoVaultTestConnectivityInput } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import { testPelagoVaultConnectivity } from './pelago-credential-vault-client'
import { formatPelagoVaultError } from './pelago-credential-vault-errors'
import { readServiceAddress, type VaultServiceState } from './pelago-credential-vault-service-state'
import { explainTryResult, type TryResultWords } from './pelago-credential-vault-try-result'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export function PelagoCredentialVaultTryOnce({
  service,
  proxyPayload,
  isReady,
  entryId,
  secretFields,
  keyRevision,
  target,
  onSampleChange
}: {
  service: VaultServiceState
  proxyPayload: PelagoVaultTestConnectivityInput['proxy'] | null
  isReady: boolean
  entryId?: string
  secretFields: Pick<PelagoVaultTestConnectivityInput, 'secretValue' | 'secondarySecret'>
  /** Grows with every change of the key, so an answer to an older key is not shown. */
  keyRevision: number
  target?: ZtcSharedRuntimeTarget
  onSampleChange: (sample: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [isTrying, setIsTrying] = useState(false)
  const [shown, setShown] = useState<{ asked: string; words: TryResultWords } | null>(null)
  const read = readServiceAddress(service.address, proxyPayload?.allowPrivateNetwork === true)
  const isGet = service.method === 'GET'
  const sample = service.sample.trim()
  const asked = JSON.stringify([service.address, service.method, sample, proxyPayload, keyRevision])
  const words = shown?.asked === asked ? shown.words : null
  const canTry = isReady && read !== null && !isTrying && (isGet || service.method === 'POST')

  const tryOnce = async (): Promise<void> => {
    if (!canTry || !proxyPayload) {
      return
    }
    const query = isGet ? sample.replace(/^\?/, '') || read.query : ''
    const isJson = /^[[{]/.test(sample)
    setIsTrying(true)
    await runWithFinally(
      async () => {
        try {
          const result = await testPelagoVaultConnectivity(
            {
              ...(entryId ? { entryId } : {}),
              testUrl: query ? `${read.address}?${query}` : read.address,
              method: isGet ? 'GET' : 'POST',
              headers: {
                ...(!isGet && isJson ? { 'content-type': 'application/json' } : {}),
                ...Object.fromEntries(
                  Object.entries(service.sampleHeaders ?? {}).map(([name, value]) => [name.toLowerCase(), value])
                )
              },
              ...(isGet ? {} : { body: sample }),
              proxy: proxyPayload,
              ...secretFields
            },
            target
          )
          setShown({
            asked,
            words: explainTryResult(
              result.status === null && result.error
                ? { ...result, error: formatPelagoVaultError(result.error, t, result.error) }
                : result,
              { scheme: proxyPayload.authScheme ?? 'bearer', keyName: proxyPayload.headerName ?? '' },
              t
            )
          })
        } catch (err) {
          setShown({
            asked,
            words: {
              isOk: false,
              title: t('pelago.vault.try.notSent', 'Nothing was sent'),
              advice: formatPelagoVaultError(err, t, t('pelago.vault.testFailedFallback', 'Connectivity test failed.')),
              answer: null
            }
          })
        }
      },
      () => setIsTrying(false)
    )
  }

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border/80 bg-muted/15 p-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor="vault-sample">
          {isGet
            ? t('pelago.vault.try.queryLabel', 'Try it: what to add after "?" (optional)')
            : t('pelago.vault.try.sampleLabel', 'Try it: sample text to send')}
        </Label>
        {isGet ? (
          <Input
            id="vault-sample"
            variant="code"
            density="compact"
            value={service.sample}
            onChange={(e) => onSampleChange(e.target.value)}
            placeholder="q=test"
          />
        ) : (
          <Textarea
            id="vault-sample"
            variant="code"
            rows={2}
            value={service.sample}
            onChange={(e) => onSampleChange(e.target.value)}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="xs" variant="outline" disabled={!canTry} onClick={() => void tryOnce()}>
          {isTrying ? (
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <Play className="size-3" aria-hidden />
          )}
          {isTrying ? t('pelago.vault.try.busy', 'Trying…') : t('pelago.vault.try.button', 'Try it once')}
        </Button>
        <span className="min-w-0 flex-1 basis-40 text-3xs text-muted-foreground">
          {t('pelago.vault.try.hint', 'Sends one real request from this computer. The service may count it.')}
        </span>
      </div>
      {words ? (
        <div
          role="status"
          className={cn(
            'flex min-w-0 flex-col gap-1 rounded-md border px-2.5 py-2 text-2xs',
            words.isOk
              ? 'border-status-success-border bg-status-success-background text-status-success'
              : 'border-destructive/30 bg-destructive/10 text-destructive'
          )}
        >
          <span className="flex items-start gap-1.5 font-medium">
            {words.isOk ? (
              <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            ) : (
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            )}
            <span className="min-w-0 break-words">{words.title}</span>
          </span>
          {words.advice ? <p className="break-words text-foreground">{words.advice}</p> : null}
          {words.answer ? (
            <p className="break-all font-mono text-3xs text-foreground/80">{words.answer}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
