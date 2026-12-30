// Validation and parsing for worksheet options (title, filter, totals, widths, wrap, charts).
import { OfficeInputError } from './pelago-office-xml'

export const MIN_EXPLICIT_WIDTH = 4
export const MAX_EXPLICIT_WIDTH = 120
export const MAX_TITLE_LINES = 10
export const MAX_CHARTS_PER_SHEET = 10

export const ALLOWED_SHEET_KEYS: ReadonlySet<string> = new Set([
  'name',
  'title',
  'rows',
  'header',
  'filter',
  'total_rows',
  'number_formats',
  'column_widths',
  'wrap_columns',
  'charts'
])

const ALLOWED_FORMAT_ITEM_KEYS = new Set(['column', 'format'])
const ALLOWED_WIDTH_ITEM_KEYS = new Set(['column', 'width'])
const ALLOWED_CHART_KEYS = new Set(['type', 'title', 'categories', 'series', 'place'])
const ALLOWED_SERIES_KEYS = new Set(['name', 'values'])
const ALLOWED_CHART_TYPES = new Set(['column', 'bar', 'line', 'pie'])

export type ChartType = 'column' | 'bar' | 'line' | 'pie'

export type ChartSeriesInput = {
  name: string
  values: string
}

export type ChartInput = {
  type: ChartType
  title: string
  categories: string
  series: ChartSeriesInput[]
  place?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Rejects unknown keys loudly so typos (e.g. `chart` instead of `charts`) are never silently ignored. */
export function assertAllowedKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  where: string
): void {
  const unknown = Object.keys(obj).filter((key) => !allowed.has(key))
  if (unknown.length > 0) {
    throw new OfficeInputError(
      `${where}: unknown option ${unknown.map((k) => `"${k}"`).join(', ')}. Supported options: ${[...allowed].join(', ')}.`
    )
  }
}

export function assertFormatItemKeys(item: Record<string, unknown>, sheetName: string): void {
  assertAllowedKeys(item, ALLOWED_FORMAT_ITEM_KEYS, `number_formats of sheet "${sheetName}"`)
}

export function readTitleLines(raw: unknown, sheetName: string): string[] {
  if (raw === undefined || raw === null) {
    return []
  }
  const rawLines: string[] = []
  if (typeof raw === 'string') {
    rawLines.push(...raw.split(/\r?\n/))
  } else if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item !== 'string') {
        throw new OfficeInputError(
          `title of sheet "${sheetName}": each line must be text, for example "Monthly Sales" or ["Monthly Sales", "2026-12-01 to 2026-12-31"].`
        )
      }
      rawLines.push(...item.split(/\r?\n/))
    }
  } else {
    throw new OfficeInputError(
      `title of sheet "${sheetName}": must be text or a list of text lines, for example "Monthly Sales" or ["Title", "Subtitle"].`
    )
  }
  const lines = rawLines.map((line) => line.trim()).filter((line) => line.length > 0)
  if (lines.length > MAX_TITLE_LINES) {
    throw new OfficeInputError(
      `title of sheet "${sheetName}": has ${lines.length} lines; at most ${MAX_TITLE_LINES} title lines are supported.`
    )
  }
  return lines
}

export function readFilterFlag(
  raw: unknown,
  sheetName: string,
  hasHeader: boolean,
  dataRowCount: number
): boolean {
  if (raw === undefined || raw === null) {
    return false
  }
  if (typeof raw !== 'boolean') {
    throw new OfficeInputError(`filter of sheet "${sheetName}": must be true or false.`)
  }
  if (!raw) {
    return false
  }
  if (!hasHeader || dataRowCount === 0) {
    throw new OfficeInputError(
      `filter of sheet "${sheetName}": needs a header row (remove header: false and include at least one row).`
    )
  }
  return true
}

export function readTotalRows(
  raw: unknown,
  sheetName: string,
  availableRowsAfterHeader: number
): number | undefined {
  if (raw === undefined || raw === null) {
    return undefined
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0) {
    throw new OfficeInputError(
      `total_rows of sheet "${sheetName}": must be a whole number >= 0 (for example 1).`
    )
  }
  if (raw > availableRowsAfterHeader) {
    throw new OfficeInputError(
      `total_rows of sheet "${sheetName}" is ${raw}, but the sheet only has ${availableRowsAfterHeader} row(s) after the header.`
    )
  }
  return raw
}

export function readColumnWidths(
  raw: unknown,
  sheetName: string,
  resolveColumn: (place: string) => number
): Map<number, number> {
  const result = new Map<number, number>()
  if (raw === undefined || raw === null) {
    return result
  }
  let pairs: [unknown, unknown][]
  if (Array.isArray(raw)) {
    pairs = raw.map((entry) => {
      if (!isRecord(entry)) {
        throw new OfficeInputError(
          `column_widths of sheet "${sheetName}": each item must be an object like {"column": "A", "width": 14}.`
        )
      }
      assertAllowedKeys(entry, ALLOWED_WIDTH_ITEM_KEYS, `column_widths of sheet "${sheetName}"`)
      return [entry.column, entry.width]
    })
  } else if (isRecord(raw)) {
    pairs = Object.entries(raw)
  } else {
    throw new OfficeInputError(
      `column_widths of sheet "${sheetName}": must be a list such as [{"column": "A", "width": 14}].`
    )
  }
  for (const [column, width] of pairs) {
    const place = typeof column === 'string' ? column.trim() : ''
    const index = resolveColumn(place)
    if (index < 0) {
      throw new OfficeInputError(
        `column_widths of sheet "${sheetName}": there is no column "${place}". Give a column letter or header name, for example [{"column": "A", "width": 14}].`
      )
    }
    if (
      typeof width !== 'number' ||
      !Number.isFinite(width) ||
      width < MIN_EXPLICIT_WIDTH ||
      width > MAX_EXPLICIT_WIDTH
    ) {
      throw new OfficeInputError(
        `column_widths of sheet "${sheetName}" column "${place}": width must be a number between ${MIN_EXPLICIT_WIDTH} and ${MAX_EXPLICIT_WIDTH} (got ${String(width)}). Example: [{"column": "A", "width": 14}].`
      )
    }
    result.set(index, width)
  }
  return result
}

export function readWrapColumns(
  raw: unknown,
  sheetName: string,
  resolveColumn: (place: string) => number
): Set<number> {
  const result = new Set<number>()
  if (raw === undefined || raw === null) {
    return result
  }
  if (!Array.isArray(raw)) {
    throw new OfficeInputError(
      `wrap_columns of sheet "${sheetName}": must be a list of column letters or header names, for example ["D", "Notes"].`
    )
  }
  for (const item of raw) {
    const place = typeof item === 'string' ? item.trim() : ''
    const index = resolveColumn(place)
    if (index < 0) {
      throw new OfficeInputError(
        `wrap_columns of sheet "${sheetName}": there is no column "${place}". Give a column letter or header name, for example ["D", "Notes"].`
      )
    }
    result.add(index)
  }
  return result
}

export function readChartInputs(raw: unknown, sheetName: string): ChartInput[] {
  if (raw === undefined || raw === null) {
    return []
  }
  if (!Array.isArray(raw)) {
    throw new OfficeInputError(
      `charts of sheet "${sheetName}": must be a list of chart objects, for example [{"type": "line", "title": "Trend", "categories": "A3:A33", "series": [{"name": "Sales", "values": "B3:B33"}]}].`
    )
  }
  if (raw.length > MAX_CHARTS_PER_SHEET) {
    throw new OfficeInputError(
      `charts of sheet "${sheetName}": ${raw.length} charts are too many; at most ${MAX_CHARTS_PER_SHEET} charts per sheet are supported.`
    )
  }
  return raw.map((entry, idx) => {
    const label = `chart #${idx + 1} of sheet "${sheetName}"`
    if (!isRecord(entry)) {
      throw new OfficeInputError(
        `${label}: must be an object with type, title, categories, and series.`
      )
    }
    assertAllowedKeys(entry, ALLOWED_CHART_KEYS, label)
    const rawType = typeof entry.type === 'string' ? entry.type.trim().toLowerCase() : ''
    if (!ALLOWED_CHART_TYPES.has(rawType)) {
      throw new OfficeInputError(
        `${label}: type "${String(entry.type ?? '')}" is not supported. Use one of: column, bar, line, pie.`
      )
    }
    const type = rawType as ChartType
    if (entry.title !== undefined && entry.title !== null && typeof entry.title !== 'string') {
      throw new OfficeInputError(`${label}: title must be text.`)
    }
    const title = typeof entry.title === 'string' ? entry.title.trim() : ''
    const categories = typeof entry.categories === 'string' ? entry.categories.trim() : ''
    if (!categories) {
      throw new OfficeInputError(
        `${label}: missing "categories" cell range, for example "A3:A33".`
      )
    }
    if (!Array.isArray(entry.series) || entry.series.length === 0) {
      throw new OfficeInputError(
        `${label}: "series" must be a non-empty list such as [{"name": "Sales", "values": "B3:B33"}].`
      )
    }
    if (type === 'pie' && entry.series.length > 1) {
      throw new OfficeInputError(
        `${label}: a pie chart takes 1 series (got ${entry.series.length}). Use column, bar, or line for multiple series.`
      )
    }
    const series = entry.series.map((s, sIdx): ChartSeriesInput => {
      const sLabel = `${label} series #${sIdx + 1}`
      if (!isRecord(s)) {
        throw new OfficeInputError(`${sLabel}: must be an object like {"name": "Sales", "values": "B3:B33"}.`)
      }
      assertAllowedKeys(s, ALLOWED_SERIES_KEYS, sLabel)
      if (s.name !== undefined && s.name !== null && typeof s.name !== 'string') {
        throw new OfficeInputError(`${sLabel}: "name" must be text.`)
      }
      const name = typeof s.name === 'string' && s.name.trim() ? s.name.trim() : `Series ${sIdx + 1}`
      const values = typeof s.values === 'string' ? s.values.trim() : ''
      if (!values) {
        throw new OfficeInputError(
          `${sLabel} ("${name}"): missing "values" cell range, for example "B3:B33".`
        )
      }
      return { name, values }
    })
    let place: string | undefined
    if (entry.place !== undefined && entry.place !== null) {
      if (typeof entry.place !== 'string' || !entry.place.trim()) {
        throw new OfficeInputError(`${label}: "place" must be a cell address such as "M2".`)
      }
      place = entry.place.trim().toUpperCase()
    }
    return { type, title, categories, series, ...(place ? { place } : {}) }
  })
}
