// Accessible character-offset source highlight viewer with passage/full-doc modes and mode-aware editor jump.
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Code2,
  FileText,
  Maximize2,
  Minimize2
} from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type {
  PelagoArtifactProducerKind,
  PelagoArtifactSource,
  PelagoGroundingSpan
} from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { usePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import {
  openEvidenceSourceInEditor,
  type PelagoArtifactFreshnessItem
} from './pelago-artifacts-client'
import { detectOfficePreviewKind } from './pelago-office-preview-model'
import { buildHighlightedSegments } from './pelago-highlight-segments'
import { PelagoOfficeSnapshotView } from './PelagoOfficeSnapshotView'

export function PelagoSourceHighlightViewer({
  source,
  spans,
  activeSpanId,
  worktreeId,
  hostId,
  producerKind,
  freshness,
  onSelectSpan,
  onJumpedToEditor
}: {
  source: PelagoArtifactSource
  spans: readonly PelagoGroundingSpan[]
  activeSpanId: string | null
  worktreeId?: string | null
  hostId?: ExecutionHostId
  producerKind?: PelagoArtifactProducerKind
  freshness?: PelagoArtifactFreshnessItem
  onSelectSpan: (spanId: string) => void
  onJumpedToEditor?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const tier = usePelagoWorkspaceTier()
  const [fullDocument, setFullDocument] = useState(false)
  const activeMarkRef = useRef<HTMLElement | null>(null)

  const groundedSpans = useMemo(
    () => spans.filter((s) => s.alignmentStatus !== 'ungrounded' && s.charStart !== null),
    [spans]
  )
  const rawSelected = activeSpanId ? (spans.find((s) => s.spanId === activeSpanId) ?? null) : null
  const isSelectedUngrounded = Boolean(
    rawSelected && (rawSelected.alignmentStatus === 'ungrounded' || rawSelected.charStart === null)
  )
  const activeIndex = isSelectedUngrounded
    ? -1
    : groundedSpans.findIndex((s) => s.spanId === activeSpanId)
  const activeSpan = isSelectedUngrounded
    ? null
    : activeIndex !== -1
      ? groundedSpans[activeIndex]!
      : (groundedSpans[0] ?? null)
  const effectiveActiveId = activeSpan?.spanId ?? null

  const fullText = source.snapshotText ?? ''
  const officeKind = useMemo(
    () => detectOfficePreviewKind(source.mediaType, source.label),
    [source.label, source.mediaType]
  )
  const snapshotTruncated = fullText.length > 0 && source.charLength > fullText.length
  const fullSegments = useMemo(
    () =>
      fullDocument && fullText && !officeKind
        ? buildHighlightedSegments(fullText, groundedSpans, effectiveActiveId)
        : [],
    [effectiveActiveId, fullDocument, fullText, groundedSpans, officeKind]
  )

  useEffect(() => {
    if (fullDocument && activeMarkRef.current) {
      const reducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      activeMarkRef.current.scrollIntoView({
        block: 'center',
        behavior: reducedMotion ? 'auto' : 'smooth'
      })
    }
  }, [effectiveActiveId, fullDocument])

  const canJumpToEditor = Boolean(
    source.kind === 'file' &&
    source.absolutePath &&
    (source.worktreeId ??
      worktreeId ??
      (hostId ?? LOCAL_EXECUTION_HOST_ID) === LOCAL_EXECUTION_HOST_ID)
  )

  const handleStep = (delta: number) => {
    if (groundedSpans.length === 0) {
      return
    }
    const base = activeIndex === -1 ? 0 : activeIndex
    const nextIdx = (base + delta + groundedSpans.length) % groundedSpans.length
    onSelectSpan(groundedSpans[nextIdx]!.spanId)
  }

  const handleJumpToEditor = () => {
    const opened = openEvidenceSourceInEditor({
      source,
      span: activeSpan,
      worktreeId,
      hostId,
      producerKind,
      switchToEngineering: tier !== 'pro'
    })
    if (opened) {
      onJumpedToEditor?.()
    } else {
      toast.error(
        t(
          'pelago.evidence.editorJumpFailed',
          'Could not locate the source file in an active workspace.'
        )
      )
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-border bg-card p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <FileText className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span
            className="truncate font-mono text-2xs font-medium text-foreground"
            title={source.label}
          >
            {source.label}
          </span>
          {activeSpan?.pageNumber != null ? (
            <Badge variant="outline">
              <span className="font-mono tabular-nums">
                {`${officeKind === 'pptx' ? 'S.' : 'P.'}${activeSpan.pageNumber}${source.pageCount ? `/${source.pageCount}` : ''}`}
              </span>
            </Badge>
          ) : null}
          {activeSpan?.rowNumber != null && activeSpan.columnName ? (
            <Badge variant="outline">
              <span className="font-mono tabular-nums">
                {`R${activeSpan.rowNumber} · ${activeSpan.columnName}`}
              </span>
            </Badge>
          ) : null}
          {activeSpan?.lineStart ? (
            <Badge variant="secondary">
              <span className="font-mono tabular-nums">
                {activeSpan.lineEnd && activeSpan.lineEnd !== activeSpan.lineStart
                  ? `L${activeSpan.lineStart}-L${activeSpan.lineEnd}`
                  : `L${activeSpan.lineStart}`}
              </span>
            </Badge>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {groundedSpans.length > 1 ? (
            <div className="flex items-center gap-0.5">
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                onClick={() => handleStep(-1)}
                aria-label={t('pelago.evidence.prevSpan', 'Previous match')}
              >
                <ChevronLeft className="size-3.5" />
              </Button>
              <span className="px-1 font-mono text-3xs tabular-nums text-muted-foreground">
                {`${(activeIndex === -1 ? 0 : activeIndex) + 1}/${groundedSpans.length}`}
              </span>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                onClick={() => handleStep(1)}
                aria-label={t('pelago.evidence.nextSpan', 'Next match')}
              >
                <ChevronRight className="size-3.5" />
              </Button>
            </div>
          ) : null}
          {fullText ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              onClick={() => setFullDocument((prev) => !prev)}
            >
              {fullDocument ? (
                <>
                  <Minimize2 className="size-3" aria-hidden />
                  <span>{t('pelago.evidence.showExcerpt', 'Excerpt')}</span>
                </>
              ) : (
                <>
                  <Maximize2 className="size-3" aria-hidden />
                  <span>{t('pelago.evidence.showFullDoc', 'Full source')}</span>
                </>
              )}
            </Button>
          ) : null}
          {canJumpToEditor ? (
            <Button type="button" size="xs" variant="outline" onClick={handleJumpToEditor}>
              <Code2 className="size-3" aria-hidden />
              <span>{t('pelago.evidence.openInEditor', 'Locate in editor')}</span>
            </Button>
          ) : null}
        </div>
      </div>

      {freshness && (freshness.status === 'stale' || freshness.status === 'missing') ? (
        <div
          role="status"
          className="flex items-center gap-1.5 rounded-md border border-status-warning-border bg-status-warning-background px-2.5 py-1.5 text-2xs text-status-warning-text"
        >
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
          <span>
            {freshness.status === 'stale'
              ? t(
                  'pelago.evidence.sourceStale',
                  'Source file has changed since extraction; showing the verified snapshot.'
                )
              : t(
                  'pelago.evidence.sourceMissing',
                  'Original file is no longer on disk; showing the verified snapshot.'
                )}
          </span>
        </div>
      ) : null}

      {snapshotTruncated && fullDocument ? (
        <div
          role="status"
          className="flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-2xs text-muted-foreground"
        >
          <AlertTriangle className="size-3.5 shrink-0 text-status-warning" aria-hidden />
          <span>
            {t(
              'pelago.evidence.snapshotTruncated',
              'Inline snapshot shows the first 256 KiB. Use "Locate in editor" for spans further down the file.'
            )}
          </span>
        </div>
      ) : null}

      {fullDocument && fullText && officeKind ? (
        <PelagoOfficeSnapshotView
          kind={officeKind}
          text={fullText}
          label={source.label}
          spans={groundedSpans}
          activeSpanId={effectiveActiveId}
          maxHeightClass="max-h-72"
          onSelectSpan={onSelectSpan}
        />
      ) : fullDocument && fullText ? (
        <pre className="scrollbar-sleek max-h-72 overflow-y-auto rounded-md border border-border/70 bg-muted/30 p-3 font-mono text-2xs leading-relaxed whitespace-pre-wrap break-words text-foreground/90">
          {fullSegments.map((seg) =>
            seg.spanId ? (
              <mark
                key={seg.key}
                ref={seg.active ? activeMarkRef : undefined}
                role="button"
                tabIndex={0}
                onClick={() => onSelectSpan(seg.spanId!)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    onSelectSpan(seg.spanId!)
                  }
                }}
                className={cn(
                  'cursor-pointer rounded-xs px-0.5 text-foreground transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  seg.active
                    ? 'border-b-2 border-annotation-highlight bg-search-match/30 font-medium dark:bg-search-match/20'
                    : 'bg-search-match/15 hover:bg-search-match/25 dark:bg-search-match/10 dark:hover:bg-search-match/20'
                )}
              >
                {seg.text}
              </mark>
            ) : (
              <span key={seg.key}>{seg.text}</span>
            )
          )}
        </pre>
      ) : activeSpan && activeSpan.matchedText ? (
        <div className="rounded-md border border-border/70 bg-muted/30 p-3 font-mono text-2xs leading-relaxed whitespace-pre-wrap break-words text-muted-foreground">
          {activeSpan.contextBefore ? <span>{`…${activeSpan.contextBefore}`}</span> : null}
          <mark className="rounded-xs border-b-2 border-annotation-highlight bg-search-match/30 px-0.5 font-medium text-foreground dark:bg-search-match/20">
            {activeSpan.matchedText}
          </mark>
          {activeSpan.contextAfter ? <span>{`${activeSpan.contextAfter}…`}</span> : null}
        </div>
      ) : (
        <p className="text-2xs text-muted-foreground">
          {t(
            'pelago.evidence.noGroundedPassage',
            'No grounded passage available for this selection.'
          )}
        </p>
      )}
    </div>
  )
}
