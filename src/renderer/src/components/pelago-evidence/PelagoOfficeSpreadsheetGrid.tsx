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

function resolveColumnIndexForSheet(
  sheet: OfficeSheetPreview,
  args: {
    colHeader: string | null
    rowNumber: number | null
    colStart?: number | null
    matchedText?: string | null
  }
): number {
  const { colHeader, rowNumber, colStart, matchedText } = args
  const rowCells =
    rowNumber === sheet.headerRowNumber
      ? sheet.headers
      : (sheet.rows.find((r) => r.rowNumber === rowNumber)?.cells ?? null)
  const matchingCols: number[] = []
  if (colHeader) {
    for (let i = 0; i < sheet.headers.length; i += 1) {
      if (sheet.headers[i] === colHeader) {
        matchingCols.push(i)
      }
    }
  }
  if (matchingCols.length === 1) {
    return matchingCols[0]!
  }
  if (colHeader) {
    const colFallback = /^col_(\d+)$/.exec(colHeader)
    if (colFallback) {
      const idx = Number.parseInt(colFallback[1]!, 10) - 1
      if (idx >= 0) {
        return idx
      }
    }
  }
  if (rowCells && typeof colStart === 'number' && colStart >= 1) {
    let cursor = 1
    for (let i = 0; i < rowCells.length; i += 1) {
      const cellLen = rowCells[i]?.length ?? 0
      if (colStart >= cursor && colStart <= cursor + cellLen) {
        if (matchingCols.length === 0 || matchingCols.includes(i)) {
          return i
        }
      }
      cursor += cellLen + 1
    }
  }
  if (rowCells && matchedText?.trim()) {
    const needle = matchedText.trim().toLowerCase()
    const candidates = matchingCols.length > 0 ? matchingCols : rowCells.map((_, i) => i)
    const textHit = candidates.find((idx) => (rowCells[idx] ?? '').toLowerCase().includes(needle))
    if (textHit !== undefined) {
      return textHit
    }
  }
  return matchingCols[0] ?? -1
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
      const colIdx = resolveColumnIndexForSheet(activeSheet, {
        colHeader,
        rowNumber: span.rowNumber,
        colStart: span.colStart,
        matchedText: span.matchedText
      })
      const key = `${span.rowNumber}:${colIdx}`
      if (!map.has(key) || span.spanId === activeSpanId) {
        map.set(key, span)
      }
    }
    return map
  }, [activeSheet, activeSpanId, spans])

  const targetColIndex = activeSheet
    ? resolveColumnIndexForSheet(activeSheet, {
        colHeader: targetColHeader,
        rowNumber: targetRowNumber,
        colStart: activeSpan?.colStart ?? reveal?.colStart ?? null,
        matchedText: targetMatchedText
      })
    : -1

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
          <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur-xs reduce-effects:bg-muted">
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
                const isPrimaryActiveHeader =
                  isActiveHeader && (targetColIndex === colIdx || (targetColIndex === -1 && colIdx === 0))
                return (
                  <th
                    key={colIdx}
                    ref={isPrimaryActiveHeader ? activeCellRef : undefined}
                    className={cn(
                      'max-w-96 truncate border-r border-b border-border/70 px-2.5 py-1.5 font-semibold text-foreground last:border-r-0',
                      isActiveHeader &&
                        'bg-search-match/30 ring-1 ring-inset ring-annotation-highlight dark:bg-search-match/20'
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
                          'max-w-[28rem] border-r border-border/50 px-2.5 py-1 align-top break-words text-foreground/90 last:border-r-0',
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
