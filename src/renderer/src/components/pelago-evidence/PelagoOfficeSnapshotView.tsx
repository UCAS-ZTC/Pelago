// Zero-dependency read-only rich Office viewer (XLSX/CSV/TSV grid, DOCX blocks, PPTX slide deck) with reveal scrolling.
import { useEffect, useMemo, useRef } from 'react'
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PelagoGroundingSpan } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  parseDelimitedTableForPreview,
  parseDocxBlocksForPreview,
  parsePptxSlidesForPreview,
  parseXlsxSheetsForPreview,
  type OfficeDocBlock,
  type OfficePreviewKind
} from './pelago-office-preview-model'
import {
  PelagoOfficeSpreadsheetGrid,
  renderOfficeInlineHighlight
} from './PelagoOfficeSpreadsheetGrid'

export type OfficeRevealTarget = {
  lineNumber?: number | null
  colStart?: number | null
  pageNumber?: number | null
  rowNumber?: number | null
  columnName?: string | null
  matchedText?: string | null
}

function DocBlocksList({
  blocks,
  spans,
  activeSpanId,
  revealLine,
  revealText,
  onSelectSpan,
  activeRef
}: {
  blocks: readonly OfficeDocBlock[]
  spans: readonly PelagoGroundingSpan[]
  activeSpanId?: string | null
  revealLine?: number | null
  revealText?: string | null
  onSelectSpan?: (spanId: string) => void
  activeRef: React.MutableRefObject<HTMLElement | null>
}): React.JSX.Element {
  const lineSpanMap = useMemo(() => {
    const map = new Map<number, PelagoGroundingSpan>()
    for (const s of spans) {
      if (s.alignmentStatus === 'ungrounded' || s.lineStart == null) {
        continue
      }
      const end = s.lineEnd ?? s.lineStart
      for (let ln = s.lineStart; ln <= end; ln += 1) {
        if (!map.has(ln) || s.spanId === activeSpanId) {
          map.set(ln, s)
        }
      }
    }
    return map
  }, [activeSpanId, spans])

  return (
    <div className="space-y-2">
      {blocks.map((block) => {
        if (block.kind === 'table') {
          return (
            <div
              key={`tbl-${block.startLine}`}
              className="overflow-x-auto rounded-md border border-border/70 bg-background"
            >
              <table className="w-full border-collapse text-left text-2xs">
                <tbody>
                  {block.rows.map((row) => {
                    const span = lineSpanMap.get(row.lineNumber) ?? null
                    const isActive =
                      (span && span.spanId === activeSpanId) || revealLine === row.lineNumber
                    return (
                      <tr
                        key={row.lineNumber}
                        ref={
                          isActive
                            ? (el) => {
                                activeRef.current = el
                              }
                            : undefined
                        }
                        onClick={span && onSelectSpan ? () => onSelectSpan(span.spanId) : undefined}
                        className={cn(
                          'border-b border-border/50 last:border-b-0',
                          span && onSelectSpan && 'cursor-pointer',
                          isActive
                            ? 'bg-search-match/30 font-medium dark:bg-search-match/20'
                            : span
                              ? 'bg-search-match/15 hover:bg-search-match/25'
                              : undefined
                        )}
                      >
                        {row.cells.map((cell, idx) => (
                          <td
                            key={idx}
                            className="border-r border-border/50 px-2.5 py-1.5 align-top break-words last:border-r-0"
                          >
                            {isActive
                              ? renderOfficeInlineHighlight(cell, span?.matchedText ?? revealText)
                              : cell}
                          </td>
                        ))}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )
        }

        const span = lineSpanMap.get(block.lineNumber) ?? null
        const isActive = (span && span.spanId === activeSpanId) || revealLine === block.lineNumber
        return (
          <p
            key={`p-${block.lineNumber}`}
            ref={
              isActive
                ? (el) => {
                    activeRef.current = el
                  }
                : undefined
            }
            onClick={span && onSelectSpan ? () => onSelectSpan(span.spanId) : undefined}
            className={cn(
              'rounded-sm px-2 py-1 text-xs leading-relaxed break-words text-foreground/90',
              span && onSelectSpan && 'cursor-pointer',
              isActive
                ? 'border-l-2 border-annotation-highlight bg-search-match/25 font-medium dark:bg-search-match/20'
                : span
                  ? 'bg-search-match/10 hover:bg-search-match/20'
                  : undefined
            )}
          >
            {isActive
              ? renderOfficeInlineHighlight(block.text, span?.matchedText ?? revealText)
              : block.text}
          </p>
        )
      })}
    </div>
  )
}

const EMPTY_SPANS: readonly PelagoGroundingSpan[] = []

export function PelagoOfficeSnapshotView({
  kind,
  text,
  label,
  spans = EMPTY_SPANS,
  activeSpanId = null,
  reveal = null,
  maxHeightClass = 'max-h-80',
  onSelectSpan
}: {
  kind: OfficePreviewKind
  text: string
  label: string
  spans?: readonly PelagoGroundingSpan[]
  activeSpanId?: string | null
  reveal?: OfficeRevealTarget | null
  maxHeightClass?: string
  onSelectSpan?: (spanId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeBlockRef = useRef<HTMLElement | null>(null)
  const activeSlideRef = useRef<HTMLDivElement | null>(null)
  const activeSpan = activeSpanId ? (spans.find((s) => s.spanId === activeSpanId) ?? null) : null
  const revealLine = activeSpan?.lineStart ?? reveal?.lineNumber ?? null
  const revealRow = activeSpan?.rowNumber ?? reveal?.rowNumber ?? null
  const revealPage = activeSpan?.pageNumber ?? reveal?.pageNumber ?? null
  const revealText = activeSpan?.matchedText ?? reveal?.matchedText ?? null

  const parsedSheets = useMemo(() => {
    const opts = { revealRowNumber: revealRow, revealLineNumber: revealLine }
    if (kind === 'xlsx') {
      return parseXlsxSheetsForPreview(text, opts)
    }
    if (kind === 'csv') {
      return parseDelimitedTableForPreview(text, ',', label, opts)
    }
    if (kind === 'tsv') {
      return parseDelimitedTableForPreview(text, '\t', label, opts)
    }
    return null
  }, [kind, label, revealLine, revealRow, text])

  const parsedDocx = useMemo(
    () => (kind === 'docx' ? parseDocxBlocksForPreview(text, { revealLineNumber: revealLine }) : null),
    [kind, revealLine, text]
  )
  const parsedPptx = useMemo(
    () =>
      kind === 'pptx'
        ? parsePptxSlidesForPreview(text, {
            revealLineNumber: revealLine,
            revealPageNumber: revealPage
          })
        : null,
    [kind, revealLine, revealPage, text]
  )

  useEffect(() => {
    const target = activeBlockRef.current ?? activeSlideRef.current
    if (!target) {
      return
    }
    const reduced =
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    target.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' })
  }, [activeSpanId, revealLine, revealPage, kind])

  const truncatedNotice = (
    <p className="text-3xs text-muted-foreground">
      {t(
        'pelago.evidence.officePreviewTruncated',
        'Preview capped for responsiveness. Open in your default app to view the complete workbook.'
      )}
    </p>
  )

  if (parsedSheets) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-1.5">
        <PelagoOfficeSpreadsheetGrid
          sheets={parsedSheets.sheets}
          spans={spans}
          activeSpanId={activeSpanId}
          reveal={reveal}
          maxHeightClass={maxHeightClass}
          onSelectSpan={onSelectSpan}
        />
        {parsedSheets.truncated ? truncatedNotice : null}
      </div>
    )
  }

  if (parsedPptx) {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-1.5">
        <div className={cn('scrollbar-sleek space-y-3 overflow-y-auto pr-1', maxHeightClass)}>
          {parsedPptx.slides.map((slide) => {
            const isTargetSlide = slide.slideNumber > 0 && revealPage === slide.slideNumber
            return (
              <div
                key={`slide-${slide.slideNumber}`}
                ref={isTargetSlide ? activeSlideRef : undefined}
                className={cn(
                  'space-y-2 rounded-lg border bg-card p-3',
                  isTargetSlide
                    ? 'border-annotation-highlight ring-1 ring-annotation-highlight/60'
                    : 'border-border'
                )}
              >
                <div className="flex items-center justify-between gap-2 border-b border-border/60 pb-1.5">
                  <Badge variant={isTargetSlide ? 'default' : 'outline'}>
                    <span className="font-mono tabular-nums">
                      {slide.slideNumber > 0
                        ? t('pelago.evidence.slideNumber', 'Slide {{n}}', { n: slide.slideNumber })
                        : t('pelago.evidence.slideIntro', 'Intro')}
                    </span>
                  </Badge>
                </div>
                {slide.blocks.length > 0 ? (
                  <DocBlocksList
                    blocks={slide.blocks}
                    spans={spans}
                    activeSpanId={activeSpanId}
                    revealLine={revealLine}
                    revealText={revealText}
                    onSelectSpan={onSelectSpan}
                    activeRef={activeBlockRef}
                  />
                ) : (
                  <p className="text-2xs text-muted-foreground">
                    {t('pelago.evidence.emptySlide', 'No text content on this slide.')}
                  </p>
                )}
              </div>
            )
          })}
        </div>
        {parsedPptx.truncated ? truncatedNotice : null}
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      <div
        className={cn(
          'scrollbar-sleek overflow-y-auto rounded-md border border-border/70 bg-card p-3',
          maxHeightClass
        )}
      >
        {parsedDocx && parsedDocx.blocks.length > 0 ? (
          <DocBlocksList
            blocks={parsedDocx.blocks}
            spans={spans}
            activeSpanId={activeSpanId}
            revealLine={revealLine}
            revealText={revealText}
            onSelectSpan={onSelectSpan}
            activeRef={activeBlockRef}
          />
        ) : (
          <p className="text-2xs text-muted-foreground">
            {t('pelago.evidence.emptyOfficeDoc', 'No text content extracted from this document.')}
          </p>
        )}
      </div>
      {parsedDocx?.truncated ? truncatedNotice : null}
    </div>
  )
}
