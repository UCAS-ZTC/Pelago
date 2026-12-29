// Inbound Bearer token minting (least-privilege skill allowlist, validated quotas, scoped pairing summary) & revocation list.
import { useState } from 'react'
import { Copy, KeyRound, Plus, Share2, SlidersHorizontal, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoA2aClientTokenMeta } from '../../../../shared/pelago-a2a/pelago-a2a-contract'

export type PelagoA2aTokenMintRequest = {
  label: string
  allowedSkillIds: string[]
  maxRequestsPerHour: number
  maxCostUsdPerRun: number
}

function formatTokenCostCap(cost: number): string {
  return cost < 0.01 ? cost.toFixed(3) : cost.toFixed(2)
}

function buildPairingSummaryText({
  cardUrl,
  endpointUrl,
  skillIds,
  mintedToken
}: {
  cardUrl: string | null
  endpointUrl: string | null
  skillIds: readonly string[]
  mintedToken: { label: string; rawToken: string; allowedSkillIds?: readonly string[] } | null
}): string {
  const effectiveSkills =
    mintedToken?.allowedSkillIds && !mintedToken.allowedSkillIds.includes('*')
      ? skillIds.filter((id) => mintedToken.allowedSkillIds!.includes(id))
      : skillIds
  const lines = [
    'Pelago A2A Peer Pairing Summary',
    ...(cardUrl ? [`Agent Card URL: ${cardUrl}`] : []),
    ...(endpointUrl ? [`Endpoint URL: ${endpointUrl}`] : []),
    `Exposed Skills: ${effectiveSkills.length > 0 ? effectiveSkills.join(', ') : '(none exposed yet)'}`
  ]
  if (mintedToken) {
    lines.push(`Token Label: ${mintedToken.label}`)
    lines.push(`Bearer Token (one-time secret): ${mintedToken.rawToken}`)
  } else {
    lines.push('Bearer Token: <mint a new token on the server to share securely>')
  }
  return lines.join('\n')
}

export function PelagoA2aTokensSection({
  tokens,
  tokenLabel,
  visibleMintedToken,
  cardUrl,
  endpointUrl,
  exposedSkills,
  busy,
  offline,
  onTokenLabelChange,
  onMintToken,
  onDismissMinted,
  onCopyText,
  onRevokeToken
}: {
  tokens: readonly PelagoA2aClientTokenMeta[]
  tokenLabel: string
  visibleMintedToken: {
    tokenId: string
    label: string
    rawToken: string
    allowedSkillIds?: readonly string[]
  } | null
  cardUrl: string | null
  endpointUrl: string | null
  exposedSkills: readonly { id: string; name: string }[]
  busy: boolean
  offline: boolean
  onTokenLabelChange: (v: string) => void
  onMintToken: (req: PelagoA2aTokenMintRequest) => void
  onDismissMinted: () => void
  onCopyText: (value: string) => void
  onRevokeToken: (tokenId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [showQuotas, setShowQuotas] = useState(false)
  const [allowAllSkills, setAllowAllSkills] = useState(true)
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>([])
  const [maxReqPerHour, setMaxReqPerHour] = useState('60')
  const [maxCostUsd, setMaxCostUsd] = useState('1.00')

  const skillIds = exposedSkills.map((s) => s.id)
  const activeScopedSkills = selectedSkillIds.filter((id) => skillIds.includes(id))
  const canCopyPairing = Boolean(cardUrl || endpointUrl)
  const missingMintInputs =
    !tokenLabel.trim() || (!allowAllSkills && activeScopedSkills.length === 0)
  const mintDisabledReason =
    !busy && !offline && missingMintInputs
      ? t(
          'pelago.a2a.mintTokenDisabledReason',
          'Enter a team name and select at least one shared workflow.'
        )
      : undefined

  const handleCopyPairing = (includeToken: boolean) => {
    onCopyText(
      buildPairingSummaryText({
        cardUrl,
        endpointUrl,
        skillIds,
        mintedToken:
          includeToken && visibleMintedToken
            ? {
                label: visibleMintedToken.label,
                rawToken: visibleMintedToken.rawToken,
                allowedSkillIds: visibleMintedToken.allowedSkillIds
              }
            : null
      })
    )
  }

  const toggleSkill = (id: string) => {
    if (allowAllSkills) {
      setAllowAllSkills(false)
      setSelectedSkillIds([id])
      return
    }
    setSelectedSkillIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    )
  }

  const handleMintSubmit = () => {
    const label = tokenLabel.trim()
    if (!label) {
      return
    }
    // Fail closed: never escalate an empty scoped selection back to wildcard `*`.
    if (!allowAllSkills && activeScopedSkills.length === 0) {
      toast.error(
        t('pelago.a2a.tokenSkillScopeRequired', 'Select at least one shared workflow or choose All Workflows (*).')
      )
      return
    }
    const rawReq = maxReqPerHour.trim()
    const parsedReq = rawReq === '' ? 60 : Number(rawReq)
    if (!Number.isInteger(parsedReq) || parsedReq < 1 || parsedReq > 1_000) {
      toast.error(
        t(
          'pelago.a2a.invalidTokenRateLimit',
          'Max requests / hour must be an integer between 1 and 1000.'
        )
      )
      return
    }
    const rawCost = maxCostUsd.trim()
    const parsedCost = rawCost === '' ? 1 : Number(rawCost)
    if (!Number.isFinite(parsedCost) || parsedCost < 0.001 || parsedCost > 100) {
      toast.error(
        t('pelago.a2a.invalidTokenCostLimit', 'Max cost USD / run must be a number between 0.001 and 100.')
      )
      return
    }
    onMintToken({
      label,
      allowedSkillIds: allowAllSkills ? ['*'] : activeScopedSkills,
      maxRequestsPerHour: parsedReq,
      maxCostUsdPerRun: Math.round(parsedCost * 1_000) / 1_000
    })
  }

  return (
    <div className="flex flex-col gap-2 border-t border-border/70 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <KeyRound className="size-3.5 text-muted-foreground" aria-hidden />
          <span className="text-2xs font-medium text-foreground">
            {t('pelago.a2a.tokensTitle', 'Access Keys for Partner Teams ({{n}})', { n: tokens.length })}
          </span>
        </div>
        {canCopyPairing ? (
          <Button size="xs" variant="ghost" onClick={() => handleCopyPairing(false)}>
            <Share2 className="size-3" aria-hidden />
            {t('pelago.a2a.copyPairingSummary', 'Copy Pairing Info')}
          </Button>
        ) : null}
      </div>

      {visibleMintedToken ? (
        <div className="flex flex-col gap-1 rounded-lg border border-[var(--status-success-border)] bg-[var(--status-success-background)] p-2.5 text-3xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-foreground">
              {t('pelago.a2a.copyOnceBanner', 'Copy access key for "{{label}}" now (shown once):', {
                label: visibleMintedToken.label
              })}
            </span>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={t('pelago.a2a.dismissToken', 'Dismiss token')}
              onClick={onDismissMinted}
            >
              <X className="size-3" aria-hidden />
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <code className="min-w-0 flex-1 truncate rounded bg-background px-2 py-1 font-mono">
              {visibleMintedToken.rawToken}
            </code>
            <Button
              size="xs"
              variant="outline"
              onClick={() => onCopyText(visibleMintedToken.rawToken)}
            >
              <Copy className="size-3" aria-hidden />
              {t('pelago.a2a.copy', 'Copy')}
            </Button>
            {canCopyPairing ? (
              <Button size="xs" variant="secondary" onClick={() => handleCopyPairing(true)}>
                <Share2 className="size-3" aria-hidden />
                {t('pelago.a2a.copyPairingWithToken', 'Pairing + Key')}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="flex items-center gap-1.5">
        <Input
          density="compact"
          value={tokenLabel}
          placeholder={t('pelago.a2a.tokenLabelPlaceholder', 'Partner team name (e.g. Legal AI)')}
          onChange={(e) => onTokenLabelChange(e.target.value)}
        />
        <Button
          type="button"
          size="icon-xs"
          variant={showQuotas ? 'secondary' : 'outline'}
          aria-pressed={showQuotas}
          aria-label={t('pelago.a2a.tokenQuotaToggle', 'Configure key scope and limits')}
          onClick={() => setShowQuotas((prev) => !prev)}
        >
          <SlidersHorizontal className="size-3" aria-hidden />
        </Button>
        {(() => {
          const mintButton = (
            <Button size="xs" disabled={busy || offline || missingMintInputs} onClick={handleMintSubmit}>
              <Plus className="size-3" aria-hidden />
              {t('pelago.a2a.createToken', 'Create Key')}
            </Button>
          )
          return mintDisabledReason ? (
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex cursor-not-allowed" title={mintDisabledReason}>
                    {mintButton}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={4}>
                  {mintDisabledReason}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          ) : (
            mintButton
          )
        })()}
      </div>

      {showQuotas ? (
        <div className="flex flex-col gap-2 rounded-lg border bg-muted/20 p-2.5 text-3xs">
          <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground">
                {t('pelago.a2a.tokenRateLimitLabel', 'Max Requests / Hour (1–1000)')}
              </span>
              <Input
                variant="code"
                density="compact"
                type="number"
                min={1}
                max={1000}
                value={maxReqPerHour}
                onChange={(e) => setMaxReqPerHour(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground">
                {t('pelago.a2a.tokenCostLimitLabel', 'Max Cost USD / Run ($0.001–$100)')}
              </span>
              <Input
                variant="code"
                density="compact"
                type="number"
                min={0.001}
                max={100}
                step="0.1"
                value={maxCostUsd}
                onChange={(e) => setMaxCostUsd(e.target.value)}
              />
            </label>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-muted-foreground">
              {t('pelago.a2a.tokenSkillScopeLabel', 'Allowed Shared Workflows')}
            </span>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                aria-pressed={allowAllSkills}
                onClick={() => {
                  setAllowAllSkills(true)
                  setSelectedSkillIds([])
                }}
                className={
                  allowAllSkills
                    ? 'rounded border border-primary/50 bg-primary/10 px-2 py-0.5 font-medium text-foreground'
                    : 'rounded border border-border bg-background px-2 py-0.5 text-muted-foreground hover:text-foreground'
                }
              >
                {t('pelago.a2a.tokenScopeAll', 'All Workflows (*)')}
              </button>
              {exposedSkills.map((skill) => {
                const selected = !allowAllSkills && activeScopedSkills.includes(skill.id)
                return (
                  <button
                    key={skill.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => toggleSkill(skill.id)}
                    className={
                      selected
                        ? 'rounded border border-primary/50 bg-primary/10 px-2 py-0.5 font-medium text-foreground'
                        : 'rounded border border-border bg-background px-2 py-0.5 text-muted-foreground hover:text-foreground'
                    }
                  >
                    {skill.name}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      ) : null}

      {tokens.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {tokens.map((tok) => {
            const isAll = tok.allowedSkillIds.includes('*')
            return (
              <li
                key={tok.tokenId}
                className="flex items-center justify-between gap-2 rounded-md border bg-muted/20 px-2.5 py-1.5 text-3xs"
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  <span className="font-medium text-foreground">{tok.label}</span>
                  <span className="font-mono text-muted-foreground">{tok.tokenTail}</span>
                  <Badge variant="outline">
                    <span className="font-mono">
                      {isAll
                        ? '*'
                        : t('pelago.a2a.tokenScopedSkillsCount', '{{n}} skill(s)', {
                            n: tok.allowedSkillIds.length
                          })}
                    </span>
                  </Badge>
                  <span className="text-muted-foreground">
                    ≤{tok.maxRequestsPerHour}/h · ${formatTokenCostCap(tok.maxCostUsdPerRun)}/run
                  </span>
                </div>
                <Button
                  size="icon-xs"
                  variant="ghost"
                  disabled={busy || offline}
                  aria-label={t('pelago.a2a.revokeToken', 'Revoke key')}
                  onClick={() => onRevokeToken(tok.tokenId)}
                >
                  <Trash2 className="size-3" aria-hidden />
                </Button>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}
