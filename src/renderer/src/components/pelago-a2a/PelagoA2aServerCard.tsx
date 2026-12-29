// Inbound A2A Server & Agent Card configuration card with publicBaseUrl, skill toggles & scoped Bearer tokens.
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Check, Copy, Radio } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { PelagoA2aStatusSnapshot } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoA2aServerSettingsFields } from './PelagoA2aServerSettingsFields'
import { PelagoA2aTokensSection, type PelagoA2aTokenMintRequest } from './PelagoA2aTokensSection'
import {
  configurePelagoA2aServer,
  createPelagoA2aToken,
  revokePelagoA2aToken,
  type PelagoA2aRpcTarget
} from './pelago-a2a-client'
import { formatA2aErrorMessage } from './pelago-a2a-peer-format'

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
  const [tokenLabel, setTokenLabel] = useState('')
  const [mintedToken, setMintedToken] = useState<{
    tokenId: string
    label: string
    rawToken: string
    allowedSkillIds: string[]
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

  const runServerOp = async (fn: () => Promise<void>): Promise<boolean> => {
    if (busy || offline) {
      return false
    }
    setBusy(true)
    let ok = false
    await runWithFinally(
      async () => {
        try {
          await fn()
          onChanged()
          ok = true
        } catch (err) {
          toast.error(formatA2aErrorMessage(err instanceof Error ? err.message : null, t).message)
        }
      },
      () => setBusy(false)
    )
    return ok
  }

  const toggleExposedPipeline = (pipelineId: string) => {
    const next = server.exposedPipelineIds.includes(pipelineId)
      ? server.exposedPipelineIds.filter((id) => id !== pipelineId)
      : [...server.exposedPipelineIds, pipelineId]
    void runServerOp(async () => {
      await configurePelagoA2aServer({ exposedPipelineIds: next }, target)
    })
  }

  const handleMintToken = (req: PelagoA2aTokenMintRequest) => {
    const label = req.label.trim()
    if (!label) {
      toast.error(t('pelago.a2a.tokenLabelRequired', 'Enter a team name for the new access key.'))
      return
    }
    void runServerOp(async () => {
      const res = await createPelagoA2aToken(
        {
          label,
          allowedSkillIds: req.allowedSkillIds,
          maxRequestsPerHour: req.maxRequestsPerHour,
          maxCostUsdPerRun: req.maxCostUsdPerRun
        },
        target
      )
      setMintedToken({
        tokenId: res.token.tokenId,
        label: res.token.label,
        rawToken: res.rawToken,
        allowedSkillIds: res.token.allowedSkillIds
      })
      if (tokenClearTimerRef.current) {
        clearTimeout(tokenClearTimerRef.current)
      }
      tokenClearTimerRef.current = setTimeout(() => setMintedToken(null), 60_000)
      setTokenLabel('')
      toast.success(
        t(
          'pelago.a2a.tokenCreated',
          'Access key created. Copy it now — it will not be shown again.'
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
    <section className="@container flex flex-col gap-3 rounded-xl border bg-card p-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Radio className="size-4 text-primary" aria-hidden />
            <h3 className="text-sm font-semibold text-foreground">
              {t('pelago.a2a.serverTitle', 'Let Other Teams Connect (A2A Server)')}
            </h3>
            <Badge variant={server.listening ? 'success' : 'secondary'}>
              <span>
                {server.listening
                  ? t('pelago.a2a.statusListening', 'Running (:{{port}})', {
                      port: server.listeningPort ?? server.port
                    })
                  : t('pelago.a2a.statusOff', 'Off')}
              </span>
            </Badge>
          </div>
          <p className="mt-0.5 text-2xs text-muted-foreground">
            {t(
              'pelago.a2a.serverDesc',
              'Share read-only workflows as A2A skills. External callers run in a restricted sandbox and cannot act on your behalf.'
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
          aria-label={t('pelago.a2a.enableServer', 'Allow other teams to connect (A2A)')}
        />
      </div>

      {server.lastError ? (
        (() => {
          const formatted = formatA2aErrorMessage(server.lastError, t)
          return (
            <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-2xs text-destructive">
              <div>{formatted.message}</div>
              {formatted.detail ? (
                <div className="mt-0.5 break-all font-mono text-3xs opacity-80">
                  {formatted.detail}
                </div>
              ) : null}
            </div>
          )
        })()
      ) : null}

      <PelagoA2aServerSettingsFields
        server={server}
        busy={busy}
        offline={offline}
        onSave={(patch) =>
          runServerOp(() => configurePelagoA2aServer(patch, target).then(() => {}))
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="text-2xs text-muted-foreground">
            {t('pelago.a2a.bindHostLabel', 'Who can reach it')}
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
              <SelectItem value="127.0.0.1">
                {t('pelago.a2a.bindHostLocal', 'This computer only (127.0.0.1)')}
              </SelectItem>
              <SelectItem value="0.0.0.0">
                {t('pelago.a2a.bindHostLan', 'Local network (0.0.0.0)')}
              </SelectItem>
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
          <span>{t('pelago.a2a.publicCardLabel', 'Public team card')}</span>
        </label>
      </div>

      {server.bindHost === '0.0.0.0' ? (
        <div className="flex items-center gap-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-3 py-1.5 text-3xs text-foreground">
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
          <span>
            {t(
              'pelago.a2a.lanWarning',
              'Open to your local network (0.0.0.0). Keep Public team card off and share access keys only over trusted networks or Tailscale.'
            )}
          </span>
        </div>
      ) : null}

      {pairingCardUrl ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/20 px-3 py-2 text-3xs">
          <span className="truncate font-mono text-foreground">{pairingCardUrl}</span>
          <div className="flex items-center gap-1">
            <Button size="xs" variant="ghost" onClick={() => void copyText(pairingCardUrl)}>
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
          {t('pelago.a2a.exposedPipelines', 'Shared Workflows ({{n}} active)', {
            n: agentCard.skills.length
          })}
        </span>
        {pipelines.length === 0 ? (
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.a2a.noPipelines',
              'Create a read-only direct workflow first to share it with other teams.'
            )}
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {pipelines.map((p) => {
              const selected = server.exposedPipelineIds.includes(p.pipelineId)
              const published = agentCard.skills.some((s) => s.id === p.pipelineId)
              const blockedReason =
                selected && !published
                  ? !p.enabled
                    ? t(
                        'pelago.a2a.skillDisabledReason',
                        'Not shared yet: this workflow is currently turned off.'
                      )
                    : t(
                        'pelago.a2a.skillUnsafeReason',
                        'Not shared: only enabled, read-only direct workflows can be shared with other teams (no shell commands, data writes, file extraction, tool sessions, or forwarding to other teams).'
                      )
                  : null
              const buttonEl = (
                <button
                  key={p.pipelineId}
                  type="button"
                  disabled={busy || offline}
                  aria-pressed={selected}
                  title={blockedReason ?? undefined}
                  onClick={() => toggleExposedPipeline(p.pipelineId)}
                  className={
                    selected
                      ? 'rounded-md border border-primary/50 bg-primary/10 px-2 py-1 text-3xs font-medium text-foreground'
                      : 'rounded-md border border-border bg-background px-2 py-1 text-3xs text-muted-foreground hover:text-foreground'
                  }
                >
                  {p.name}
                  {blockedReason ? ' (!)' : ''}
                </button>
              )
              if (!blockedReason) {
                return buttonEl
              }
              return (
                <Tooltip key={p.pipelineId}>
                  <TooltipTrigger asChild>{buttonEl}</TooltipTrigger>
                  <TooltipContent side="top" sideOffset={4} className="max-w-xs">
                    {blockedReason}
                  </TooltipContent>
                </Tooltip>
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
        exposedSkills={agentCard.skills.map((s) => ({ id: s.id, name: s.name }))}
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
            toast.success(t('pelago.a2a.tokenRevoked', 'Access key revoked.'))
          })
        }
      />
    </section>
  )
}
