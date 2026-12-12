// Inbound A2A Server & Agent Card configuration card with one-time Bearer token minting & revocation.
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, Copy, Radio } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { PelagoA2aStatusSnapshot } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoA2aTokensSection } from './PelagoA2aTokensSection'
import {
  configurePelagoA2aServer,
  createPelagoA2aToken,
  revokePelagoA2aToken,
  type PelagoA2aRpcTarget
} from './pelago-a2a-client'

export function PelagoA2aServerCard({
  snapshot,
  pipelines,
  target,
  offline,
  onChanged
}: {
  snapshot: PelagoA2aStatusSnapshot
  pipelines: readonly PelagoPipelineDefinition[]
  target: PelagoA2aRpcTarget
  offline: boolean
  onChanged: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { server, agentCard } = snapshot
  const [busy, setBusy] = useState(false)
  const [companyNameDraft, setCompanyNameDraft] = useState<string | null>(null)
  const [portDraft, setPortDraft] = useState<string | null>(null)
  const [tokenLabel, setTokenLabel] = useState('')
  const [mintedToken, setMintedToken] = useState<{
    tokenId: string
    label: string
    rawToken: string
  } | null>(null)
  const [copiedCard, setCopiedCard] = useState(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const tokenClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const publicBase = server.publicBaseUrl?.trim().replace(/\/+$/, '') || null
  const pairingCardUrl = publicBase
    ? `${publicBase}/.well-known/agent-card.json`
    : server.listening
      ? server.cardUrl
      : null
  const pairingEndpointUrl = server.listening || publicBase ? agentCard.url : null
  const companyName = companyNameDraft ?? server.companyName
  const portInput = portDraft ?? String(server.port)
  const visibleMintedToken =
    !offline && mintedToken && server.tokens.some((tok) => tok.tokenId === mintedToken.tokenId)
      ? mintedToken
      : null

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
      if (tokenClearTimerRef.current) {
        clearTimeout(tokenClearTimerRef.current)
      }
    }
  }, [])

  const runServerOp = async (fn: () => Promise<void>) => {
    if (busy || offline) {
      return
    }
    setBusy(true)
    await runWithFinally(
      async () => {
        try {
          await fn()
          onChanged()
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : t('pelago.a2a.opFailed', 'A2A action failed.')
          )
        }
      },
      () => setBusy(false)
    )
  }

  const toggleExposedPipeline = (pipelineId: string) => {
    const next = server.exposedPipelineIds.includes(pipelineId)
      ? server.exposedPipelineIds.filter((id) => id !== pipelineId)
      : [...server.exposedPipelineIds, pipelineId]
    void runServerOp(async () => {
      await configurePelagoA2aServer({ exposedPipelineIds: next }, target)
    })
  }

  const handleMintToken = () => {
    const label = tokenLabel.trim()
    if (!label) {
      toast.error(t('pelago.a2a.tokenLabelRequired', 'Enter a label for the new Bearer token.'))
      return
    }
    void runServerOp(async () => {
      const res = await createPelagoA2aToken(
        { label, allowedSkillIds: ['*'], maxRequestsPerHour: 60, maxCostUsdPerRun: 1 },
        target
      )
      setMintedToken({ tokenId: res.token.tokenId, label: res.token.label, rawToken: res.rawToken })
      if (tokenClearTimerRef.current) {
        clearTimeout(tokenClearTimerRef.current)
      }
      tokenClearTimerRef.current = setTimeout(() => setMintedToken(null), 60_000)
      setTokenLabel('')
      toast.success(
        t(
          'pelago.a2a.tokenCreated',
          'Bearer token created. Copy it now — it will not be shown again.'
        )
      )
    })
  }

  const copyText = async (value: string, markCard = false) => {
    try {
      await navigator.clipboard.writeText(value)
      if (markCard) {
        setCopiedCard(true)
        if (copyTimerRef.current) {
          clearTimeout(copyTimerRef.current)
        }
        copyTimerRef.current = setTimeout(() => setCopiedCard(false), 1500)
      }
      toast.success(t('pelago.a2a.copied', 'Copied to clipboard.'))
    } catch {
      toast.error(t('pelago.a2a.copyFailed', 'Clipboard copy failed.'))
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Radio className="size-4 text-primary" aria-hidden />
            <h3 className="text-sm font-semibold text-foreground">
              {t('pelago.a2a.serverTitle', 'Local A2A Server & Agent Card')}
            </h3>
            <Badge variant={server.listening ? 'success' : 'secondary'}>
              <span>
                {server.listening
                  ? t('pelago.a2a.statusListening', 'Listening :{{port}}', {
                      port: server.listeningPort ?? server.port
                    })
                  : t('pelago.a2a.statusOff', 'Off (Zero-Idle)')}
              </span>
            </Badge>
          </div>
          <p className="mt-0.5 text-2xs text-muted-foreground">
            {t(
              'pelago.a2a.serverDesc',
              'Publish read-only direct_http SOP pipelines as standard A2A v0.2.5 skills. External callers run strictly sandboxed (actsForOwner=false).'
            )}
          </p>
        </div>
        <Switch
          checked={server.enabled}
          disabled={busy || offline}
          onCheckedChange={(enabled) =>
            void runServerOp(async () => {
              if (!enabled) {
                setMintedToken(null)
              }
              await configurePelagoA2aServer({ enabled }, target)
            })
          }
          aria-label={t('pelago.a2a.enableServer', 'Enable Local A2A Server')}
        />
      </div>

      {server.lastError ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-2xs text-destructive">
          {server.lastError}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.a2a.companyNameLabel', 'Agent Card Organization Name')}
          </span>
          <div className="flex items-center gap-1.5">
            <Input
              density="compact"
              value={companyName}
              onChange={(e) => setCompanyNameDraft(e.target.value)}
            />
            <Button
              size="xs"
              variant="outline"
              disabled={busy || offline || !companyName.trim()}
              onClick={() => {
                const rawPort = portInput.trim()
                if (!/^\d+$/.test(rawPort)) {
                  toast.error(
                    t('pelago.a2a.invalidPort', 'Port must be an integer between 0 and 65535.')
                  )
                  return
                }
                const parsedPort = Number(rawPort)
                if (!Number.isInteger(parsedPort) || parsedPort < 0 || parsedPort > 65_535) {
                  toast.error(
                    t('pelago.a2a.invalidPort', 'Port must be an integer between 0 and 65535.')
                  )
                  return
                }
                void runServerOp(async () => {
                  await configurePelagoA2aServer(
                    { companyName: companyName.trim(), port: parsedPort },
                    target
                  )
                  setCompanyNameDraft(null)
                  setPortDraft(null)
                })
              }}
            >
              {t('pelago.common.save', 'Save')}
            </Button>
          </div>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.a2a.portLabel', 'Port')}
          </span>
          <Input
            variant="code"
            density="compact"
            type="number"
            min={0}
            max={65535}
            value={portInput}
            onChange={(e) => setPortDraft(e.target.value)}
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="text-2xs text-muted-foreground">
            {t('pelago.a2a.bindHostLabel', 'Bind Interface')}
          </span>
          <Select
            value={server.bindHost}
            disabled={busy || offline}
            onValueChange={(v) => {
              if (v === '127.0.0.1' || v === '0.0.0.0') {
                void runServerOp(async () => {
                  await configurePelagoA2aServer({ bindHost: v }, target)
                })
              }
            }}
          >
            <SelectTrigger size="sm" density="compact" className="h-7 w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="127.0.0.1">127.0.0.1 (Local)</SelectItem>
              <SelectItem value="0.0.0.0">0.0.0.0 (LAN)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <label className="flex items-center gap-2 text-2xs text-foreground">
          <Switch
            checked={server.publicCard}
            disabled={busy || offline}
            onCheckedChange={(publicCard) =>
              void runServerOp(async () => {
                await configurePelagoA2aServer({ publicCard }, target)
              })
            }
          />
          <span>{t('pelago.a2a.publicCardLabel', 'Public Agent Card')}</span>
        </label>
      </div>

      {server.bindHost === '0.0.0.0' ? (
        <div className="flex items-center gap-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-3 py-1.5 text-3xs text-foreground">
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
          <span>
            {t(
              'pelago.a2a.lanWarning',
              'Bound to 0.0.0.0 (LAN). Keep Public Agent Card off and share Bearer tokens only over trusted networks or Tailscale.'
            )}
          </span>
        </div>
      ) : null}

      {server.cardUrl ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-3xs">
          <span className="truncate font-mono text-foreground">{server.cardUrl}</span>
          <div className="flex items-center gap-1">
            <Button size="xs" variant="ghost" onClick={() => void copyText(server.cardUrl!)}>
              <Copy className="size-3" aria-hidden />
              {t('pelago.a2a.copyUrl', 'Copy URL')}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => void copyText(JSON.stringify(agentCard, null, 2), true)}
            >
              {copiedCard ? (
                <Check className="size-3" aria-hidden />
              ) : (
                <Copy className="size-3" aria-hidden />
              )}
              {t('pelago.a2a.copyCardJson', 'Card JSON')}
            </Button>
          </div>
        </div>
      ) : null}

      {/* Exposed Pipelines */}
      <div className="flex flex-col gap-1.5">
        <span className="text-2xs font-medium text-foreground">
          {t('pelago.a2a.exposedPipelines', 'Exposed SOP Skills ({{n}} active on card)', {
            n: agentCard.skills.length
          })}
        </span>
        {pipelines.length === 0 ? (
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.a2a.noPipelines',
              'Create a direct_http SOP pipeline first to publish it as an A2A skill.'
            )}
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {pipelines.map((p) => {
              const selected = server.exposedPipelineIds.includes(p.pipelineId)
              const published = agentCard.skills.some((s) => s.id === p.pipelineId)
              return (
                <button
                  key={p.pipelineId}
                  type="button"
                  disabled={busy || offline}
                  aria-pressed={selected}
                  onClick={() => toggleExposedPipeline(p.pipelineId)}
                  className={
                    selected
                      ? 'rounded-md border border-primary/50 bg-primary/10 px-2 py-1 text-3xs font-medium text-foreground'
                      : 'rounded-md border border-border bg-background px-2 py-1 text-3xs text-muted-foreground hover:text-foreground'
                  }
                >
                  {p.name}
                  {selected && !published ? ' (!)' : ''}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Client Bearer Tokens */}
      <PelagoA2aTokensSection
        tokens={server.tokens}
        tokenLabel={tokenLabel}
        visibleMintedToken={visibleMintedToken}
        cardUrl={pairingCardUrl}
        endpointUrl={pairingEndpointUrl}
        skillIds={agentCard.skills.map((s) => s.id)}
        busy={busy}
        offline={offline}
        onTokenLabelChange={setTokenLabel}
        onMintToken={handleMintToken}
        onDismissMinted={() => setMintedToken(null)}
        onCopyText={(val) => void copyText(val)}
        onRevokeToken={(tokenId) =>
          void runServerOp(async () => {
            if (mintedToken?.tokenId === tokenId) {
              setMintedToken(null)
            }
            await revokePelagoA2aToken(tokenId, target)
            toast.success(t('pelago.a2a.tokenRevoked', 'Token revoked.'))
          })
        }
      />
    </section>
  )
}
