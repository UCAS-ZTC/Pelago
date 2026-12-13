// Interactive read-only spreadsheet grid view for XLSX / CSV / TSV previews with cell highlight & auto-scroll.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PelagoGroundingSpan } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { extractSheetAndColumn, type OfficeSheetPreview } from './pelago-office-preview-model'
import type { OfficeRevealTarget } from './PelagoOfficeSnapshotView'

export function renderOfficeInlineHighlight(text: string, needle?: string | null): React.ReactNode {
  const query = needle?.trim()
  if (!query || query.length < 2) {
    return text
  }
  const idx = text.toLowerCase().indexOf(query.toLowerCase())
  if (idx === -1) {
    return text
  }
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded-xs border-b-2 border-annotation-highlight bg-search-match/30 px-0.5 font-medium text-foreground dark:bg-search-match/20">
        {text.slice(idx, idx + query.length)}
      </mark>
      {text.slice(idx + query.length)}
    </>
  )
}

export function PelagoOfficeSpreadsheetGrid({
  sheets,
  spans,
  activeSpanId,
  reveal,
  maxHeightClass,
  onSelectSpan
}: {
  sheets: readonly OfficeSheetPreview[]
  spans: readonly PelagoGroundingSpan[]
  activeSpanId?: string | null
  reveal?: OfficeRevealTarget | null
  maxHeightClass: string
  onSelectSpan?: (spanId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const activeSpan = activeSpanId ? (spans.find((s) => s.spanId === activeSpanId) ?? null) : null
  const targetColumnName = activeSpan?.columnName ?? reveal?.columnName ?? null
  const explicitRowNumber = activeSpan?.rowNumber ?? reveal?.rowNumber ?? null
  const targetLineNumber = activeSpan?.lineStart ?? reveal?.lineNumber ?? null
  const targetMatchedText = activeSpan?.matchedText ?? reveal?.matchedText ?? null
  const { sheetName: parsedSheetName, colHeader: targetColHeader } =
    extractSheetAndColumn(targetColumnName)

  const lineMatchedLocation = useMemo(() => {
    if (explicitRowNumber != null || targetLineNumber == null) {
      return null
    }
    for (const sheet of sheets) {
      if (sheet.headerLineNumber === targetLineNumber) {
        return { sheetName: sheet.name, rowNumber: sheet.headerRowNumber }
      }
      const hitRow = sheet.rows.find((r) => r.lineNumber === targetLineNumber)
      if (hitRow) {
        return { sheetName: sheet.name, rowNumber: hitRow.rowNumber }
      }
    }
    return null
  }, [explicitRowNumber, sheets, targetLineNumber])

  const targetSheetName = parsedSheetName ?? lineMatchedLocation?.sheetName ?? null
  const targetRowNumber = explicitRowNumber ?? lineMatchedLocation?.rowNumber ?? null
  const targetSelectionKey = `${activeSpanId ?? ''}|${targetSheetName ?? ''}|${targetRowNumber ?? ''}|${targetLineNumber ?? ''}`

  const [manualChoice, setManualChoice] = useState<{
    targetKey: string
    sheetIdx: number
  } | null>(null)
  const resolvedTargetIdx = targetSheetName
    ? sheets.findIndex((s) => s.name === targetSheetName)
    : -1
  const activeSheetIdx =
    manualChoice && manualChoice.targetKey === targetSelectionKey && sheets[manualChoice.sheetIdx]
      ? manualChoice.sheetIdx
      : Math.max(resolvedTargetIdx, 0)
  const activeSheet = sheets[activeSheetIdx] ?? null
  const activeCellRef = useRef<HTMLTableCellElement | null>(null)

  const spanCellMap = useMemo(() => {
    const map = new Map<string, PelagoGroundingSpan>()
    if (!activeSheet) {
      return map
    }
    for (const span of spans) {
      if (span.alignmentStatus === 'ungrounded' || span.rowNumber == null) {
        continue
      }
      const { sheetName, colHeader } = extractSheetAndColumn(span.columnName)
      if (sheetName && sheetName !== activeSheet.name) {
        continue
      }
      const colIdx = colHeader ? activeSheet.headers.indexOf(colHeader) : -1
      const key = `${span.rowNumber}:${colIdx}`
      if (!map.has(key) || span.spanId === activeSpanId) {
        map.set(key, span)
      }
    }
    return map
  }, [activeSheet, activeSpanId, spans])

  const targetColIndex =
    activeSheet && targetColHeader ? activeSheet.headers.indexOf(targetColHeader) : -1

  useEffect(() => {
    if (!activeCellRef.current) {
      return
    }
    const reduced =
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    activeCellRef.current.scrollIntoView({
      block: 'center',
      inline: 'center',
      behavior: reduced ? 'auto' : 'smooth'
    })
  }, [activeSheetIdx, targetRowNumber, targetColIndex, activeSpanId])

  if (!activeSheet) {
    return (
      <p className="p-3 text-2xs text-muted-foreground">
        {t('pelago.evidence.emptySpreadsheet', 'No tabular data found in this document.')}
      </p>
    )
  }

  const colCount = Math.max(
    activeSheet.headers.length,
    ...activeSheet.rows.map((r) => r.cells.length)
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {sheets.length > 1 ? (
        <div
          role="tablist"
          aria-label={t('pelago.evidence.sheetTabs', 'Worksheets')}
          className="flex flex-wrap items-center gap-1"
        >
          {sheets.map((sheet, idx) => {
            const selected = idx === activeSheetIdx
            return (
              <button
                key={`sheet-${sheet.headerLineNumber}-${sheet.name}`}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setManualChoice({ targetKey: targetSelectionKey, sheetIdx: idx })}
                className={cn(
                  'rounded-md border px-2 py-0.5 font-mono text-3xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  selected
                    ? 'border-primary/60 bg-primary/15 font-medium text-foreground'
                    : 'border-border bg-card text-muted-foreground hover:text-foreground'
                )}
              >
                {sheet.name}
              </button>
            )
          })}
        </div>
      ) : null}

      <div
        className={cn(
          'scrollbar-sleek overflow-auto rounded-md border border-border/70 bg-background',
          maxHeightClass
        )}
      >
        <table className="w-full border-collapse text-left font-mono text-2xs">
          <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur-xs">
            <tr>
              <th className="w-10 border-r border-b border-border/70 px-2 py-1.5 text-right text-3xs font-medium text-muted-foreground">
                #
              </th>
              {Array.from({ length: colCount }, (_, colIdx) => {
                const header = activeSheet.headers[colIdx] ?? `col_${colIdx + 1}`
                const isActiveHeader =
                  targetRowNumber === activeSheet.headerRowNumber &&
                  (targetColIndex === -1 || targetColIndex === colIdx) &&
                  (!targetSheetName || targetSheetName === activeSheet.name)
                return (
                  <th
                    key={colIdx}
                    className={cn(
                      'max-w-64 truncate border-r border-b border-border/70 px-2.5 py-1.5 font-semibold text-foreground last:border-r-0',
                      isActiveHeader &&
                        'bg-search-match/30 ring-1 ring-inset ring-annotation-highlight'
                    )}
                    title={header}
                  >
                    {header}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {activeSheet.rows.map((row) => {
              const rowMatchesSheet = !targetSheetName || targetSheetName === activeSheet.name
              const isTargetRow = rowMatchesSheet && targetRowNumber === row.rowNumber
              const wholeRowSpan = spanCellMap.get(`${row.rowNumber}:-1`) ?? null
              return (
                <tr
                  key={row.rowNumber}
                  className={cn(
                    'border-b border-border/50 last:border-b-0',
                    isTargetRow ? 'bg-search-match/10' : 'hover:bg-muted/30'
                  )}
                >
                  <td className="border-r border-border/60 bg-muted/30 px-2 py-1 text-right text-3xs tabular-nums text-muted-foreground">
                    {row.rowNumber}
                  </td>
                  {Array.from({ length: colCount }, (_, colIdx) => {
                    const value = row.cells[colIdx] ?? ''
                    const cellSpan = spanCellMap.get(`${row.rowNumber}:${colIdx}`) ?? wholeRowSpan
                    const isActiveCell =
                      isTargetRow &&
                      (targetColIndex === colIdx || (targetColIndex === -1 && colIdx === 0))
                    const isHighlighted = Boolean(cellSpan) || isActiveCell
                    return (
                      <td
                        key={colIdx}
                        ref={isActiveCell ? activeCellRef : undefined}
                        onClick={
                          cellSpan && onSelectSpan ? () => onSelectSpan(cellSpan.spanId) : undefined
                        }
                        className={cn(
                          'max-w-72 border-r border-border/50 px-2.5 py-1 align-top break-words text-foreground/90 last:border-r-0',
                          cellSpan && onSelectSpan && 'cursor-pointer',
                          isActiveCell
                            ? 'bg-search-match/35 font-medium ring-2 ring-inset ring-annotation-highlight dark:bg-search-match/25'
                            : isHighlighted
                              ? 'bg-search-match/15 hover:bg-search-match/25'
                              : undefined
                        )}
                      >
                        {isActiveCell
                          ? renderOfficeInlineHighlight(value, targetMatchedText)
                          : value}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
