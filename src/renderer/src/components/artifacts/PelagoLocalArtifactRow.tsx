// Row, empty states, and delete confirmation dialog for PelagoLocalArtifactsView.
import { Eye, FileCheck2, FileText, Globe, RefreshCw, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { PelagoVerificationBadge } from '@/components/pelago-evidence/PelagoVerificationBadge'
import { PelagoVisionOcrBadge } from '@/components/pelago-evidence/PelagoVisionOcrBadge'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import type {
  PelagoArtifactProducerKind,
  PelagoVerifiedArtifactSummary
} from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'

const TIMESTAMP_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit'
}

function producerKindLabel(kind: PelagoArtifactProducerKind, t: Translate): string {
  switch (kind) {
    case 'pelago_direct':
      return t('pelago.artifacts.producerDirect', 'Direct')
    case 'bot_cli':
      return t('pelago.artifacts.producerBot', 'Employee')
    case 'pipeline_step':
      return t('pelago.artifacts.producerPipeline', 'Pipeline')
    case 'a2a_remote':
      return t('pelago.artifacts.producerRemote', 'Remote A2A')
    case 'user_manual':
      return t('pelago.artifacts.producerManual', 'Manual')
  }
}

export function PelagoLocalArtifactRow({
  item,
  producerBotName,
  deleting,
  onInspect,
  onDelete
}: {
  item: PelagoVerifiedArtifactSummary
  producerBotName: string | null
  deleting: boolean
  onInspect: () => void
  onDelete: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const coverage = `${Math.round(item.verification.groundingRate * 100)}%`
  const updatedLabel = uiDateTimeFormat(TIMESTAMP_FORMAT, intlLocale).format(
    new Date(item.updatedAt)
  )
  const uniqueSources = [...new Set(item.sourceLabels)]
  const shownSources = uniqueSources.slice(0, 3)
  const extraSources = uniqueSources.length - shownSources.length
  const isWebArtifact =
    item.metadata?.provider === 'pelago_web_fetch' ||
    item.metadata?.provider === 'pelago_web_verified'
  const isWebSnapshotOnly =
    item.metadata?.provider === 'pelago_web_fetch' && item.verification.totalClaims === 0
  return (
    <li
      data-pelago-artifact-row={item.artifactId}
      className="group flex h-full flex-wrap items-start justify-between gap-3 rounded-xl border border-border/60 bg-card/60 px-4 py-3 transition-colors hover:bg-accent/40"
    >
      <button
        type="button"
        onClick={onInspect}
        className="min-w-0 flex-1 space-y-1.5 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 truncate text-sm font-medium text-foreground">{item.title}</span>
          {isWebSnapshotOnly ? (
            <Badge variant="secondary">
              {t('pelago.evidence.webSnapshotUnverified', 'Web snapshot · Unverified')}
            </Badge>
          ) : (
            <>
              {isWebArtifact && item.verification.totalClaims > 0 && item.verification.verdict === 'verified' ? (
                <Badge variant="outline" data-pelago-web-verified-badge="">
                  {t('pelago.evidence.webVerifiedBadge', 'Verified web evidence')}
                </Badge>
              ) : null}
              <PelagoVerificationBadge
                verdict={item.verification.verdict}
                groundedCount={item.verification.groundedCount}
                totalClaims={item.verification.totalClaims}
              />
              <span className="font-mono text-3xs tabular-nums text-muted-foreground">{coverage}</span>
            </>
          )}
          <PelagoVisionOcrBadge
            method={
              typeof item.metadata?.extractionMethod === 'string'
                ? item.metadata.extractionMethod
                : undefined
            }
          />
        </div>
        {item.description ? (
          <p className="line-clamp-2 text-xs leading-5 text-muted-foreground">{item.description}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5 text-3xs text-muted-foreground">
          {shownSources.map((src) => (
            <Badge key={src} variant="outline">
              {isWebArtifact ? (
                <Globe className="mr-1 size-2.5 shrink-0" aria-hidden />
              ) : (
                <FileText className="mr-1 size-2.5 shrink-0" aria-hidden />
              )}
              <span className="max-w-72 truncate">{src}</span>
            </Badge>
          ))}
          {extraSources > 0 ? <Badge variant="outline">{`+${extraSources}`}</Badge> : null}
          <span>{producerBotName ?? producerKindLabel(item.producerKind, t)}</span>
          {!isWebSnapshotOnly ? (
            <>
              <span aria-hidden>·</span>
              <span className="tabular-nums">
                {t('pelago.artifacts.spanCount', '{{count}} spans', { count: item.spanCount })}
              </span>
            </>
          ) : null}
          <span aria-hidden>·</span>
          <span className="tabular-nums">{updatedLabel}</span>
        </div>
      </button>
      <div className="flex shrink-0 items-center gap-1">
        <Button type="button" variant="ghost" size="xs" onClick={onInspect}>
          <Eye className="size-3.5" aria-hidden />
          {t('pelago.artifacts.inspect', 'Inspect')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          disabled={deleting}
          aria-label={t(
            'auto.components.artifacts.ArtifactsPage.deleteArtifact',
            'Delete artifact'
          )}
          onClick={onDelete}
        >
          <Trash2 className="size-3.5 text-muted-foreground hover:text-destructive" />
        </Button>
      </div>
    </li>
  )
}

export function PelagoLocalArtifactsNoMatches({
  onClear
}: {
  onClear: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center justify-center px-4 py-12">
      <div className="flex w-full max-w-[min(28rem,100%)] flex-col items-center gap-2 rounded-2xl border border-border bg-card p-6 text-center shadow-xs">
        <p className="text-sm font-semibold text-foreground">
          {t('pelago.artifacts.noMatchesTitle', 'No matching verified artifacts')}
        </p>
        <p className="text-xs leading-5 text-muted-foreground">
          {t(
            'pelago.artifacts.noMatchesCopy',
            'Try clearing your search query or switching the verification verdict filter.'
          )}
        </p>
        <Button type="button" variant="outline" size="sm" className="mt-1" onClick={onClear}>
          {t('pelago.artifacts.clearFilters', 'Clear filters')}
        </Button>
      </div>
    </div>
  )
}

export function PelagoLocalArtifactsEmpty({
  onRefresh
}: {
  onRefresh: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center justify-center px-4 pt-12 pb-2">
      <div className="flex w-full max-w-[min(32rem,100%)] flex-col items-center gap-3 rounded-2xl border border-border bg-card p-7 text-center shadow-xs">
        <div className="flex size-11 items-center justify-center rounded-xl border border-border/80 bg-muted/45 text-muted-foreground">
          <FileCheck2 className="size-5" aria-hidden />
        </div>
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-foreground">
            {t('pelago.artifacts.emptyTitle', 'No verified artifacts yet')}
          </h2>
          <p className="max-w-sm text-xs leading-5 text-muted-foreground">
            {t(
              'pelago.artifacts.emptyCopy',
              'Verified artifacts are stored locally whenever employees extract or verify structured facts from files, PDFs, spreadsheets, or notes — no cloud sign-in required.'
            )}
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onRefresh}>
          <RefreshCw className="size-3.5" aria-hidden />
          {t('auto.components.artifacts.ArtifactsPage.refresh', 'Refresh')}
        </Button>
      </div>
    </div>
  )
}

export function PelagoLocalArtifactDeleteDialog({
  target,
  busy,
  onClose,
  onConfirm
}: {
  target: PelagoVerifiedArtifactSummary | null
  busy: boolean
  onClose: () => void
  onConfirm: (item: PelagoVerifiedArtifactSummary) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open && !busy) {
          onClose()
        }
      }}
    >
      <DialogContent className="max-w-sm sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>
            {t('pelago.artifacts.deleteConfirmTitle', 'Remove verified artifact?')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.artifacts.deleteConfirmBody',
              '“{{title}}” and its local grounding snapshot will be permanently removed from this computer.',
              { title: target?.title ?? '' }
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onClose}>
            {t('bots.new.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={busy}
            onClick={() => {
              if (target) {
                onConfirm(target)
              }
            }}
          >
            {t('auto.components.artifacts.ArtifactsPage.delete', 'Delete')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
