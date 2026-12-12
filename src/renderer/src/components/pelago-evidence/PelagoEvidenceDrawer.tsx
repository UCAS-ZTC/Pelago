// Reusable Verification Badge, inline Evidence Section (for Live Card drill-downs), and Sheet Drawer.
import { useMemo, useState } from 'react'
import { AlertCircle, CheckCircle2, ShieldAlert, ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoAlignmentStatus,
  PelagoGroundingSpan,
  PelagoVerificationVerdict,
  ZtcEvidenceRef
} from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  resolveArtifactsTargetHostId,
  usePelagoArtifact,
  type PelagoArtifactsRuntimeTarget
} from './pelago-artifacts-client'
import { PelagoEvidenceFilterBar } from './PelagoEvidenceFilterBar'
import { PelagoSourceHighlightViewer } from './PelagoSourceHighlightViewer'

export function PelagoVerificationBadge({
  verdict,
  groundedCount,
  totalClaims,
  label,
  onClick,
  className
}: {
  verdict: PelagoVerificationVerdict
  groundedCount?: number
  totalClaims?: number
  label?: string
  onClick?: (event: React.MouseEvent) => void
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const variant =
    verdict === 'verified'
      ? 'success'
      : verdict === 'partial'
        ? 'warning'
        : verdict === 'ungrounded'
          ? 'destructive'
          : 'secondary'
  const Icon =
    verdict === 'verified'
      ? ShieldCheck
      : verdict === 'partial'
        ? ShieldAlert
        : verdict === 'ungrounded'
          ? AlertCircle
          : CheckCircle2

  const ratio =
    groundedCount !== undefined && totalClaims !== undefined
      ? ` ${groundedCount}/${totalClaims}`
      : ''
  const text =
    label ??
    (verdict === 'verified'
      ? t('pelago.evidence.badgeVerified', 'Verified{{ratio}}', { ratio })
      : verdict === 'partial'
        ? t('pelago.evidence.badgePartial', 'Partial{{ratio}}', { ratio })
        : verdict === 'ungrounded'
          ? t('pelago.evidence.badgeUngrounded', 'Ungrounded{{ratio}}', { ratio })
          : t('pelago.evidence.badgeUnverified', 'Unverified'))

  const badge = (
    <Badge variant={variant} className={className}>
      <Icon className="size-3 shrink-0" aria-hidden />
      <span className="tabular-nums">{text}</span>
    </Badge>
  )

  if (!onClick) {
    return badge
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      {badge}
    </button>
  )
}

function alignmentBadgeVariant(
  status: PelagoAlignmentStatus
): 'success' | 'warning' | 'destructive' {
  if (status === 'exact') {
    return 'success'
  }
  if (status === 'ungrounded') {
    return 'destructive'
  }
  return 'warning'
}

export function PelagoEvidenceSection({
  evidence,
  hostId,
  target,
  onJumpedToEditor
}: {
  evidence: ZtcEvidenceRef
  hostId?: ExecutionHostId
  target?: PelagoArtifactsRuntimeTarget
  onJumpedToEditor?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const resolvedHostId = hostId ?? resolveArtifactsTargetHostId(target)
  const { artifact, freshness, loading, error } = usePelagoArtifact(
    evidence.artifactId,
    target,
    true
  )
  const [filter, setFilter] = useState<'all' | 'grounded' | 'ungrounded'>('all')
  const [selectedPage, setSelectedPage] = useState<number | null>(null)
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(evidence.spanIds?.[0] ?? null)

  const baseSpans = useMemo<PelagoGroundingSpan[]>(() => {
    if (!artifact) {
      return []
    }
    const pinned =
      evidence.spanIds && evidence.spanIds.length > 0 ? new Set(evidence.spanIds) : null
    const narrowed = pinned ? artifact.spans.filter((s) => pinned.has(s.spanId)) : artifact.spans
    return narrowed.length > 0 ? narrowed : artifact.spans
  }, [artifact, evidence.spanIds])

  const availablePages = useMemo<number[]>(() => {
    const pages = new Set<number>()
    for (const s of baseSpans) {
      if (typeof s.pageNumber === 'number' && s.pageNumber >= 1) {
        pages.add(s.pageNumber)
      }
    }
    return [...pages].sort((a, b) => a - b)
  }, [baseSpans])

  const effectiveSelectedPage =
    selectedPage !== null && filter !== 'ungrounded' && availablePages.includes(selectedPage)
      ? selectedPage
      : null

  const scopedSpans = useMemo<PelagoGroundingSpan[]>(() => {
    let list = baseSpans
    if (filter === 'grounded') {
      list = list.filter((s) => s.alignmentStatus !== 'ungrounded')
    } else if (filter === 'ungrounded') {
      list = list.filter((s) => s.alignmentStatus === 'ungrounded')
    }
    if (effectiveSelectedPage !== null) {
      list = list.filter((s) => s.pageNumber === effectiveSelectedPage)
    }
    return list
  }, [baseSpans, filter, effectiveSelectedPage])

  const baseCounts = useMemo(() => {
    let grounded = 0
    let ungrounded = 0
    for (const s of baseSpans) {
      if (s.alignmentStatus === 'ungrounded') {
        ungrounded += 1
      } else {
        grounded += 1
      }
    }
    return { all: baseSpans.length, grounded, ungrounded }
  }, [baseSpans])

  const activeSpan = useMemo(() => {
    if (scopedSpans.length === 0) {
      return null
    }
    return (
      scopedSpans.find((s) => s.spanId === selectedSpanId) ??
      scopedSpans.find((s) => s.alignmentStatus !== 'ungrounded') ??
      scopedSpans[0]!
    )
  }, [scopedSpans, selectedSpanId])

  if (loading) {
    return (
      <div className="rounded-lg border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
        {t('pelago.evidence.loading', 'Loading source grounding evidence…')}
      </div>
    )
  }

  if (error || !artifact) {
    return (
      <div className="rounded-lg border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
        {error ?? t('pelago.evidence.notFound', 'Verified artifact could not be found.')}
      </div>
    )
  }

  const v = artifact.verification
  const sourceIdx = activeSpan?.sourceIndex ?? 0
  const source = artifact.sources[sourceIdx] ?? artifact.sources[0]
  const sourceSpans = scopedSpans.filter((s) => s.sourceIndex === sourceIdx)
  const sourceFreshness = freshness.find((f) => f.sourceIndex === sourceIdx)

  return (
    <section
      data-pelago-evidence-section={artifact.artifactId}
      aria-label={t('pelago.evidence.sectionTitle', 'Source Grounding Evidence')}
      className="space-y-3 border-t border-border/70 pt-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-xs font-semibold text-foreground">
            {t('pelago.evidence.sectionTitle', 'Source Grounding Evidence')}
          </span>
          <PelagoVerificationBadge
            verdict={v.verdict}
            groundedCount={v.groundedCount}
            totalClaims={v.totalClaims}
          />
        </div>
        <span className="font-mono text-3xs tabular-nums text-muted-foreground">
          {`${Math.round(v.groundingRate * 100)}%`}
        </span>
      </div>

      {source ? (
        <PelagoSourceHighlightViewer
          key={`${artifact.artifactId}:${source.sourceId}`}
          source={source}
          spans={sourceSpans}
          activeSpanId={activeSpan?.spanId ?? null}
          worktreeId={artifact.worktreeId}
          hostId={resolvedHostId}
          freshness={sourceFreshness}
          onSelectSpan={(id) => setSelectedSpanId(id)}
          onJumpedToEditor={onJumpedToEditor}
        />
      ) : null}

      <PelagoEvidenceFilterBar
        filter={filter}
        counts={baseCounts}
        availablePages={availablePages}
        effectiveSelectedPage={effectiveSelectedPage}
        onSelectFilter={(id) => {
          setFilter(id)
          if (id === 'ungrounded') {
            setSelectedPage(null)
          }
        }}
        onSelectPage={(pg) => {
          if (pg !== null && filter === 'ungrounded') {
            setFilter('all')
          }
          setSelectedPage(pg)
        }}
      />

      {scopedSpans.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border bg-muted/20 p-3 text-2xs text-muted-foreground">
          {t('pelago.evidence.noMatchingSpans', 'No spans match this filter.')}
        </p>
      ) : (
        <ul className="space-y-1.5">
          {scopedSpans.map((span) => {
            const isSelected = activeSpan?.spanId === span.spanId
            const hasOffsets =
              span.lineStart !== null && span.charStart !== null && span.charEnd !== null
            return (
              <li key={span.spanId}>
                <button
                  type="button"
                  onClick={() => setSelectedSpanId(span.spanId)}
                  className={cn(
                    'flex w-full flex-col gap-1 rounded-lg border p-2.5 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                    isSelected
                      ? 'border-primary/60 bg-accent/55'
                      : 'border-border bg-card hover:bg-muted/30'
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <Badge variant="outline">{span.extractionClass}</Badge>
                      <Badge variant={alignmentBadgeVariant(span.alignmentStatus)}>
                        {span.alignmentStatus}
                      </Badge>
                    </div>
                    <span className="font-mono text-3xs tabular-nums text-muted-foreground">
                      {span.pageNumber != null
                        ? `P.${span.pageNumber}${span.lineStart !== null ? ` · L${span.lineStart}` : ''}`
                        : span.rowNumber != null && span.columnName
                          ? `R${span.rowNumber} · ${span.columnName}`
                          : hasOffsets
                            ? `L${span.lineStart} · ${span.charStart}-${span.charEnd}`
                            : span.lineStart !== null
                              ? `L${span.lineStart}`
                              : t('pelago.evidence.notInSource', 'Not found in source')}
                    </span>
                  </div>
                  <p className="text-xs leading-snug break-words text-foreground">
                    {span.extractionText}
                  </p>
                  {span.attributes && Object.keys(span.attributes).length > 0 ? (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {Object.entries(span.attributes).map(([k, val]) => (
                        <span
                          key={k}
                          className="rounded bg-muted px-1.5 py-0.5 font-mono text-3xs text-muted-foreground"
                        >
                          {`${k}: ${String(val)}`}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

export function PelagoEvidenceDrawer({
  evidence,
  title,
  hostId,
  target,
  onClose
}: {
  evidence: ZtcEvidenceRef | null
  title?: string
  hostId?: ExecutionHostId
  target?: PelagoArtifactsRuntimeTarget
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Sheet open={evidence !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full max-w-xl sm:max-w-xl">
        <div className="shrink-0 border-b border-border px-4 py-3 pr-10">
          <SheetTitle>
            <span className="block truncate">
              {title ?? t('pelago.evidence.drawerTitle', 'Source Provenance Inspector')}
            </span>
          </SheetTitle>
        </div>
        <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-4">
          {evidence ? (
            <PelagoEvidenceSection
              key={`${evidence.artifactId}:${evidence.spanIds?.join(',') ?? ''}:${hostId ?? resolveArtifactsTargetHostId(target)}`}
              evidence={evidence}
              hostId={hostId}
              target={target}
              onJumpedToEditor={onClose}
            />
          ) : null}
        </div>
      </SheetContent>
    </Sheet>
  )
}
