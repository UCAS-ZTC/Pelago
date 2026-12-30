// Embedded Excel workbook (.xlsx) formula parsing and synchronization for PowerPoint chart edits.
import { extname } from 'node:path'
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { findElementSpans } from '../pelago-office-files/pelago-docx-xml-span'
import { OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import { cellName, columnIndex, columnLetters } from '../pelago-office-files/pelago-xlsx-cells'
import { editXlsxWorkbook } from '../pelago-office-files/pelago-xlsx-editor'
import { resolvePartTargetPath, type PptxPackage } from './pelago-pptx-edit-package'

export type ChartFormulaRef = {
  sheetName: string
  startCol0: number
  startRow1: number
  endCol0: number
  endRow1: number
}

export type ChartSheetLayout = {
  sheetName: string
  orientation: 'column' | 'row'
  /** Column-oriented: header row of series names. Row-oriented: row of category headers. */
  headerRow1: number
  /** Column-oriented: column of categories. Row-oriented: column of series names. */
  labelCol0: number
  /** First data row (1-based) and first data column (0-based). */
  dataStartRow1: number
  dataStartCol0: number
  oldCatCount: number
  oldSeriesCount: number
}

const SHEET_RANGE_RE =
  /^(?:'((?:[^']|'')+)'|([^'!]+))!\$?([A-Za-z]{1,3})\$?([1-9]\d*)(?::\$?([A-Za-z]{1,3})\$?([1-9]\d*))?$/

/** Parses an OOXML chart formula like `Sheet1!$A$2:$A$5` or `'Q4 Data'!$B$1`. */
export function parseChartFormulaRef(raw: string | null | undefined): ChartFormulaRef | null {
  const trimmed = (raw ?? '').trim()
  if (!trimmed) {
    return null
  }
  const m = SHEET_RANGE_RE.exec(trimmed)
  if (!m) {
    return null
  }
  const sheetName = (m[1] ? m[1].replace(/''/g, "'") : (m[2] ?? '')).trim()
  if (!sheetName) {
    return null
  }
  const c1 = columnIndex(m[3]!)
  const r1 = Number.parseInt(m[4]!, 10)
  const c2 = m[5] ? columnIndex(m[5]) : c1
  const r2 = m[6] ? Number.parseInt(m[6], 10) : r1
  if (c1 < 0 || c2 < 0 || !Number.isFinite(r1) || !Number.isFinite(r2)) {
    return null
  }
  return {
    sheetName,
    startCol0: Math.min(c1, c2),
    startRow1: Math.min(r1, r2),
    endCol0: Math.max(c1, c2),
    endRow1: Math.max(r1, r2)
  }
}

const SIMPLE_SHEET_NAME_RE = /^[A-Za-z_\u4E00-\u9FFF][A-Za-z0-9_.\u4E00-\u9FFF]*$/
const CELL_LIKE_NAME_RE = /^[A-Za-z]{1,3}\d+$/

function formatChartSheetName(sheetName: string): string {
  if (SIMPLE_SHEET_NAME_RE.test(sheetName) && !CELL_LIKE_NAME_RE.test(sheetName)) {
    return sheetName
  }
  return `'${sheetName.replace(/'/g, "''")}'`
}

/** Formats an absolute Excel A1 range formula for a PowerPoint chart `<c:f>` element. */
export function formatChartFormulaRange(
  sheetName: string,
  startCol0: number,
  startRow1: number,
  endCol0: number,
  endRow1: number
): string {
  const q = formatChartSheetName(sheetName)
  const c1 = columnLetters(startCol0)
  if (startCol0 === endCol0 && startRow1 === endRow1) {
    return `${q}!$${c1}$${startRow1}`
  }
  const c2 = columnLetters(endCol0)
  return `${q}!$${c1}$${startRow1}:$${c2}$${endRow1}`
}

/** Resolves a chart part's embedded `.xlsx` path from `<c:externalData r:id="..."/>`, or null when absent. */
export function resolveChartEmbeddedWorkbook(
  pkg: PptxPackage,
  chartPath: string,
  chartXml: string,
  changeNumber: number
): { path: string; bytes: Uint8Array } | null {
  const extData = findElementSpans(chartXml, new Set(['externalData']))[0]
  const relId = extData ? (extractXmlAttr(extData.attrs, 'r:id') ?? '').trim() : ''
  if (!relId) {
    return null
  }
  const rel = pkg.readPartRels(chartPath).find((r) => r.id === relId)
  if (!rel || rel.targetMode === 'External') {
    return null
  }
  const targetPath = resolvePartTargetPath(chartPath, rel.target)
  const bytes = pkg.readBytes(targetPath)
  if (!bytes) {
    return null
  }
  const ext = extname(targetPath).toLowerCase()
  if (ext !== '.xlsx') {
    throw new OfficeInputError(
      `Change #${changeNumber} (chart): embedded workbook "${targetPath}" uses unsupported format (${ext || 'unknown'}); only .xlsx embedded workbooks can be updated.`
    )
  }
  return { path: targetPath, bytes }
}

/** Infers worksheet layout (column vs row orientation and origin coordinates) from existing `<c:f>` formulas. */
export function inferChartSheetLayout(args: {
  catRef: ChartFormulaRef | null
  seriesRefs: readonly { txRef: ChartFormulaRef | null; valRef: ChartFormulaRef | null }[]
  oldCatCount: number
  oldSeriesCount: number
}): ChartSheetLayout {
  const firstVal = args.seriesRefs.find((s) => s.valRef)?.valRef ?? null
  const firstTx = args.seriesRefs.find((s) => s.txRef)?.txRef ?? null
  const sheetName = args.catRef?.sheetName ?? firstVal?.sheetName ?? firstTx?.sheetName ?? 'Sheet1'

  let orientation: 'column' | 'row' = 'column'
  if (args.catRef && args.catRef.endCol0 > args.catRef.startCol0 && args.catRef.startRow1 === args.catRef.endRow1) {
    orientation = 'row'
  } else if (firstVal && firstVal.endCol0 > firstVal.startCol0 && firstVal.startRow1 === firstVal.endRow1) {
    orientation = 'row'
  } else if (args.seriesRefs.length >= 2) {
    const t0 = args.seriesRefs[0]?.txRef
    const t1 = args.seriesRefs[1]?.txRef
    if (t0 && t1 && t0.startCol0 === t1.startCol0 && t1.startRow1 > t0.startRow1) {
      orientation = 'row'
    }
  }

  if (orientation === 'row') {
    const headerRow1 = args.catRef?.startRow1 ?? Math.max(1, (firstVal?.startRow1 ?? 2) - 1)
    const labelCol0 = firstTx?.startCol0 ?? Math.max(0, (firstVal?.startCol0 ?? 1) - 1)
    const dataStartRow1 = firstVal?.startRow1 ?? firstTx?.startRow1 ?? headerRow1 + 1
    const dataStartCol0 = firstVal?.startCol0 ?? args.catRef?.startCol0 ?? labelCol0 + 1
    return {
      sheetName,
      orientation,
      headerRow1,
      labelCol0,
      dataStartRow1,
      dataStartCol0,
      oldCatCount: args.oldCatCount,
      oldSeriesCount: args.oldSeriesCount
    }
  }

  const headerRow1 = firstTx?.startRow1 ?? Math.max(1, (firstVal?.startRow1 ?? args.catRef?.startRow1 ?? 2) - 1)
  const labelCol0 = args.catRef?.startCol0 ?? Math.max(0, (firstVal?.startCol0 ?? 1) - 1)
  const dataStartRow1 = firstVal?.startRow1 ?? args.catRef?.startRow1 ?? headerRow1 + 1
  const dataStartCol0 = firstVal?.startCol0 ?? firstTx?.startCol0 ?? labelCol0 + 1
  return {
    sheetName,
    orientation,
    headerRow1,
    labelCol0,
    dataStartRow1,
    dataStartCol0,
    oldCatCount: args.oldCatCount,
    oldSeriesCount: args.oldSeriesCount
  }
}

/** Updates individual numeric cells inside a chart's embedded `.xlsx` using `editXlsxWorkbook`. */
export function syncChartEmbeddedWorkbookCells(
  pkg: PptxPackage,
  workbook: { path: string; bytes: Uint8Array },
  updates: readonly { sheet: string; cell: string; value: number }[]
): void {
  if (updates.length === 0) {
    return
  }
  const edited = editXlsxWorkbook(
    workbook.bytes,
    updates.map((u) => ({ sheet: u.sheet, cell: u.cell, value: u.value })),
    { label: workbook.path, allowRefErrors: true }
  )
  pkg.writeBytes(workbook.path, edited.bytes)
}

/** Updates categories, series names, values, and table bounds in a chart's embedded `.xlsx` via `editXlsxWorkbook`. */
export function syncChartEmbeddedWorkbookFull(
  pkg: PptxPackage,
  workbook: { path: string; bytes: Uint8Array },
  layout: ChartSheetLayout,
  categories: readonly string[],
  series: readonly { name: string; values: readonly number[] }[]
): void {
  const sheet = layout.sheetName
  const ops: Record<string, unknown>[] = []

  if (layout.orientation === 'column') {
    const newSer = series.length
    const newCat = categories.length
    if (newSer < layout.oldSeriesCount) {
      for (let c = layout.oldSeriesCount - 1; c >= newSer; c -= 1) {
        ops.push({ sheet, delete_column: columnLetters(layout.dataStartCol0 + c) })
      }
    } else if (newSer > layout.oldSeriesCount) {
      for (let c = layout.oldSeriesCount; c < newSer; c += 1) {
        ops.push({
          sheet,
          insert_column: columnLetters(layout.dataStartCol0 + c),
          header: series[c]!.name
        })
      }
    }
    if (newCat < layout.oldCatCount) {
      const delRows: number[] = []
      for (let r = newCat; r < layout.oldCatCount; r += 1) {
        delRows.push(layout.dataStartRow1 + r)
      }
      ops.push({ sheet, delete_rows: delRows })
    } else if (newCat > layout.oldCatCount) {
      const extra = newCat - layout.oldCatCount
      const insertAt =
        layout.oldCatCount > 0 ? layout.dataStartRow1 + layout.oldCatCount - 1 : layout.dataStartRow1
      ops.push({ sheet, insert_rows: insertAt, count: extra })
    }
    for (let s = 0; s < newSer; s += 1) {
      ops.push({
        sheet,
        cell: cellName(layout.headerRow1 - 1, layout.dataStartCol0 + s),
        value: series[s]!.name
      })
    }
    ops.push({
      sheet,
      range: cellName(layout.dataStartRow1 - 1, layout.labelCol0),
      values: categories.map((cat) => [cat])
    })
    ops.push({
      sheet,
      range: cellName(layout.dataStartRow1 - 1, layout.dataStartCol0),
      values: categories.map((_, rIdx) => series.map((s) => s.values[rIdx] ?? 0))
    })
  } else {
    const newSer = series.length
    const newCat = categories.length
    if (newCat < layout.oldCatCount) {
      for (let c = layout.oldCatCount - 1; c >= newCat; c -= 1) {
        ops.push({ sheet, delete_column: columnLetters(layout.dataStartCol0 + c) })
      }
    } else if (newCat > layout.oldCatCount) {
      for (let c = layout.oldCatCount; c < newCat; c += 1) {
        ops.push({
          sheet,
          insert_column: columnLetters(layout.dataStartCol0 + c),
          header: categories[c]!
        })
      }
    }
    if (newSer < layout.oldSeriesCount) {
      const delRows: number[] = []
      for (let r = newSer; r < layout.oldSeriesCount; r += 1) {
        delRows.push(layout.dataStartRow1 + r)
      }
      ops.push({ sheet, delete_rows: delRows })
    } else if (newSer > layout.oldSeriesCount) {
      const extra = newSer - layout.oldSeriesCount
      const insertAt =
        layout.oldSeriesCount > 0 ? layout.dataStartRow1 + layout.oldSeriesCount - 1 : layout.dataStartRow1
      ops.push({ sheet, insert_rows: insertAt, count: extra })
    }
    for (let c = 0; c < newCat; c += 1) {
      ops.push({
        sheet,
        cell: cellName(layout.headerRow1 - 1, layout.dataStartCol0 + c),
        value: categories[c]!
      })
    }
    ops.push({
      sheet,
      range: cellName(layout.dataStartRow1 - 1, layout.labelCol0),
      values: series.map((s) => [s.name])
    })
    ops.push({
      sheet,
      range: cellName(layout.dataStartRow1 - 1, layout.dataStartCol0),
      values: series.map((s) => categories.map((_, cIdx) => s.values[cIdx] ?? 0))
    })
  }

  const edited = editXlsxWorkbook(workbook.bytes, ops, {
    label: workbook.path,
    allowRefErrors: true
  })
  pkg.writeBytes(workbook.path, edited.bytes)
}
