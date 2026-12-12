// Inbound Bearer token minting (with one-time copy + pairing summary + dismiss) and revocation list for PelagoA2aServerCard.
import { Copy, KeyRound, Plus, Share2, Trash2, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoA2aClientTokenMeta } from '../../../../shared/pelago-a2a/pelago-a2a-contract'

function buildPairingSummaryText({
  cardUrl,
  endpointUrl,
  skillIds,
  mintedToken
}: {
  cardUrl: string | null
  endpointUrl: string | null
  skillIds: readonly string[]
  mintedToken: { label: string; rawToken: string } | null
}): string {
  const lines = [
    'Pelago A2A Peer Pairing Summary',
    ...(cardUrl ? [`Agent Card URL: ${cardUrl}`] : []),
    ...(endpointUrl ? [`Endpoint URL: ${endpointUrl}`] : []),
    `Exposed Skills: ${skillIds.length > 0 ? skillIds.join(', ') : '(none exposed yet)'}`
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
  skillIds,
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
  visibleMintedToken: { tokenId: string; label: string; rawToken: string } | null
  cardUrl: string | null
  endpointUrl: string | null
  skillIds: readonly string[]
  busy: boolean
  offline: boolean
  onTokenLabelChange: (v: string) => void
  onMintToken: () => void
  onDismissMinted: () => void
  onCopyText: (value: string) => void
  onRevokeToken: (tokenId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const canCopyPairing = Boolean(cardUrl || endpointUrl)
  const handleCopyPairing = (includeToken: boolean) => {
    onCopyText(
      buildPairingSummaryText({
        cardUrl,
        endpointUrl,
        skillIds,
        mintedToken:
          includeToken && visibleMintedToken
            ? { label: visibleMintedToken.label, rawToken: visibleMintedToken.rawToken }
            : null
      })
    )
  }

  return (
    <div className="flex flex-col gap-2 border-t border-border/70 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <KeyRound className="size-3.5 text-muted-foreground" aria-hidden />
          <span className="text-2xs font-medium text-foreground">
            {t('pelago.a2a.tokensTitle', 'Inbound Bearer Tokens ({{n}})', { n: tokens.length })}
          </span>
        </div>
        {canCopyPairing ? (
          <Button size="xs" variant="ghost" onClick={() => handleCopyPairing(false)}>
            <Share2 className="size-3" aria-hidden />
            {t('pelago.a2a.copyPairingSummary', 'Copy Pairing Summary')}
          </Button>
        ) : null}
      </div>
      {visibleMintedToken ? (
        <div className="flex flex-col gap-1 rounded-lg border border-[var(--status-success-border)] bg-[var(--status-success-background)] p-2.5 text-3xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-foreground">
              {t('pelago.a2a.copyOnceBanner', 'Copy token for "{{label}}" now (shown once):', {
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
                {t('pelago.a2a.copyPairingWithToken', 'Pairing + Token')}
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
        <Button size="xs" disabled={busy || offline || !tokenLabel.trim()} onClick={onMintToken}>
          <Plus className="size-3" aria-hidden />
          {t('pelago.a2a.createToken', 'Mint Token')}
        </Button>
      </div>
      {tokens.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {tokens.map((tok) => (
            <li
              key={tok.tokenId}
              className="flex items-center justify-between gap-2 rounded-md border bg-muted/20 px-2.5 py-1.5 text-3xs"
            >
              <div className="min-w-0 flex-1">
                <span className="font-medium text-foreground">{tok.label}</span>
                <span className="ml-2 font-mono text-muted-foreground">{tok.tokenTail}</span>
                <span className="ml-2 text-muted-foreground">
                  ≤{tok.maxRequestsPerHour}/h · ${tok.maxCostUsdPerRun.toFixed(2)}/run
                </span>
              </div>
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={busy || offline}
                aria-label={t('pelago.a2a.revokeToken', 'Revoke token')}
                onClick={() => onRevokeToken(tok.tokenId)}
              >
                <Trash2 className="size-3" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
