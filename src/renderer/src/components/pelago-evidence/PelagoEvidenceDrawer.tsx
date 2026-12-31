// Reusable Verification Badge, inline Evidence Section (for Live Card drill-downs), and Sheet Drawer.
import { useMemo, useState } from 'react'
import { X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Sheet, SheetClose, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoAlignmentStatus,
  PelagoGroundingSpan,
  ZtcEvidenceRef
} from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  resolveArtifactsTargetHostId,
  usePelagoArtifact,
  type PelagoArtifactsRuntimeTarget
} from './pelago-artifacts-client'
import { PelagoEvidenceFilterBar } from './PelagoEvidenceFilterBar'
import { detectOfficePreviewKind, extractSheetAndColumn } from './pelago-office-preview-model'
import { PelagoNumberDifferenceNote } from './PelagoNumberDifferenceNote'
import { PelagoSourceHighlightViewer } from './PelagoSourceHighlightViewer'
import { PelagoVerificationBadge } from './PelagoVerificationBadge'
import { PelagoVisionOcrBadge } from './PelagoVisionOcrBadge'

export { PelagoVerificationBadge }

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

export function alignmentStatusLabel(status: PelagoAlignmentStatus, t: Translate): string {
  switch (status) {
    case 'exact':
      return t('pelago.evidence.alignmentExact', 'Exact')
    case 'greater':
      return t('pelago.evidence.alignmentGreater', 'Broader')
    case 'lesser':
      return t('pelago.evidence.alignmentLesser', 'Partial')
    case 'fuzzy':
      return t('pelago.evidence.alignmentFuzzy', 'Fuzzy')
    case 'ungrounded':
      return t('pelago.evidence.alignmentUngrounded', 'Not in the source')
  }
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
  const [selectedSheet, setSelectedSheet] = useState<string | null>(null)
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

  const availableSheets = useMemo<string[]>(() => {
    const sheets: string[] = []
    const seen = new Set<string>()
    for (const s of baseSpans) {
      const { sheetName } = extractSheetAndColumn(s.columnName)
      if (sheetName && !seen.has(sheetName)) {
        seen.add(sheetName)
        sheets.push(sheetName)
      }
    }
    return sheets
  }, [baseSpans])

  const effectiveSelectedPage =
    selectedPage !== null && filter !== 'ungrounded' && availablePages.includes(selectedPage)
      ? selectedPage
      : null
  const effectiveSelectedSheet =
    selectedSheet !== null && filter !== 'ungrounded' && availableSheets.includes(selectedSheet)
      ? selectedSheet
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
    if (effectiveSelectedSheet !== null) {
      list = list.filter(
        (s) => extractSheetAndColumn(s.columnName).sheetName === effectiveSelectedSheet
      )
    }
    return list
  }, [baseSpans, filter, effectiveSelectedPage, effectiveSelectedSheet])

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
        {t('pelago.evidence.loading', 'Loading the source text…')}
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
  const isWebSnapshotOnly = source?.kind === 'web_page' && v.totalClaims === 0

  return (
    <section
      data-pelago-evidence-section={artifact.artifactId}
      aria-label={t('pelago.evidence.sectionTitle', 'Source text')}
      className="space-y-3 border-t border-border/70 pt-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-foreground">
            {t('pelago.evidence.sectionTitle', 'Source text')}
          </span>
          {isWebSnapshotOnly ? (
            <Badge variant="secondary" data-pelago-web-snapshot-badge="">
              {t('pelago.evidence.webSnapshotUnverified', 'Web snapshot · Unverified')}
            </Badge>
          ) : (
            <>
              {source?.kind === 'web_page' && v.totalClaims > 0 && v.verdict === 'verified' ? (
                <Badge variant="outline" data-pelago-web-verified-badge="">
                  {t('pelago.evidence.webVerifiedBadge', 'Verified web evidence')}
                </Badge>
              ) : null}
              <PelagoVerificationBadge
                verdict={v.verdict}
                groundedCount={v.groundedCount}
                totalClaims={v.totalClaims}
              />
            </>
          )}
          <PelagoVisionOcrBadge
            method={
              source?.extractionMethod ??
              (typeof artifact.metadata?.extractionMethod === 'string'
                ? artifact.metadata.extractionMethod
                : undefined)
            }
          />
        </div>
        {!isWebSnapshotOnly ? (
          <span className="font-mono text-3xs tabular-nums text-muted-foreground">
            {`${Math.round(v.groundingRate * 100)}%`}
          </span>
        ) : null}
      </div>

      {source ? (
        <PelagoSourceHighlightViewer
          key={`${artifact.artifactId}:${source.sourceId}`}
          source={source}
          spans={sourceSpans}
          activeSpanId={activeSpan?.spanId ?? null}
          worktreeId={artifact.worktreeId}
          hostId={resolvedHostId}
          producerKind={artifact.producerKind}
          freshness={sourceFreshness}
          onSelectSpan={(id) => setSelectedSpanId(id)}
          onJumpedToEditor={onJumpedToEditor}
        />
      ) : null}

      {!isWebSnapshotOnly ? (
        <PelagoEvidenceFilterBar
          filter={filter}
          counts={baseCounts}
          availablePages={availablePages}
          effectiveSelectedPage={effectiveSelectedPage}
          pagePrefix={
            source &&
            detectOfficePreviewKind(
              source.mediaType,
              source.kind === 'web_page' ? '' : source.label
            ) === 'pptx'
              ? 'S.'
              : 'P.'
          }
          availableSheets={availableSheets}
          effectiveSelectedSheet={effectiveSelectedSheet}
          onSelectFilter={(id) => {
            setFilter(id)
            if (id === 'ungrounded') {
              setSelectedPage(null)
              setSelectedSheet(null)
            }
          }}
          onSelectPage={(pg) => {
            if (pg !== null && filter === 'ungrounded') {
              setFilter('all')
            }
            setSelectedPage(pg)
          }}
          onSelectSheet={(sheet) => {
            if (sheet !== null && filter === 'ungrounded') {
              setFilter('all')
            }
            setSelectedSheet(sheet)
          }}
        />
      ) : null}

      {isWebSnapshotOnly ? (
        <p
          data-pelago-web-snapshot-hint=""
          className="rounded-lg border border-dashed border-border bg-muted/20 p-3 text-2xs leading-relaxed text-muted-foreground"
        >
          {t(
            'pelago.evidence.webSnapshotHint',
            'This is the saved text of the web page. Nothing in it has been checked yet. Once an employee checks it, you see each key figure and where it is in the source.'
          )}
        </p>
      ) : scopedSpans.length === 0 ? (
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
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <Badge variant="outline">{span.extractionClass}</Badge>
                      <Badge variant={alignmentBadgeVariant(span.alignmentStatus)}>
                        {alignmentStatusLabel(span.alignmentStatus, t)}
                      </Badge>
                    </div>
                    <span className="min-w-0 break-all font-mono text-3xs tabular-nums text-muted-foreground">
                      {span.pageNumber != null
                        ? `${
                            detectOfficePreviewKind(
                              artifact.sources[span.sourceIndex]?.mediaType,
                              artifact.sources[span.sourceIndex]?.label
                            ) === 'pptx'
                              ? 'S.'
                              : 'P.'
                          }${span.pageNumber}${span.lineStart !== null ? ` · L${span.lineStart}` : ''}`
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
                  <PelagoNumberDifferenceNote difference={span.numberDifference} />
                  {span.attributes && Object.keys(span.attributes).length > 0 ? (
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {Object.entries(span.attributes).map(([k, val]) => (
                        <span
                          key={k}
                          className="max-w-full break-all rounded bg-muted px-1.5 py-0.5 font-mono text-3xs text-muted-foreground"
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
      <SheetContent side="right" showCloseButton={false} className="w-full sm:max-w-[min(56rem,62vw)]">
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
            <SheetTitle className="min-w-0 flex-1">
              <span className="block truncate">
                {title ?? t('pelago.evidence.drawerTitle', 'See the source text')}
              </span>
            </SheetTitle>
            <SheetClose asChild>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={t('auto.components.ui.sheet.1189e9fe0a', 'Close')}
              >
                <X className="size-3.5" aria-hidden />
              </Button>
            </SheetClose>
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
        </div>
      </SheetContent>
    </Sheet>
  )
}
