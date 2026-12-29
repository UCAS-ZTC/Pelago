// A step that answered with data and no summary: what a card, a message or a file shows of it instead of the code.
import { withoutResultBlock } from '../../../shared/ztc-events/ztc-result-block'

const MAX_ROWS = 50

type Plain = string | number | boolean

const isPlain = (value: unknown): value is Plain =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

function isRow(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

const cell = (value: unknown): string =>
  (isPlain(value) ? String(value) : '').replace(/\s+/g, ' ').replaceAll('|', '/').trim()

function table(rows: readonly Record<string, unknown>[]): string {
  const heads = [...new Set(rows.flatMap((row) => Object.keys(row).filter((key) => isPlain(row[key]))))]
  return [
    `| ${heads.map(cell).join(' | ')} |`,
    `| ${heads.map(() => '---').join(' | ')} |`,
    ...rows.slice(0, MAX_ROWS).map((row) => `| ${heads.map((head) => cell(row[head])).join(' | ')} |`)
  ].join('\n')
}

function part([key, value]: [string, unknown]): string[] {
  if (isPlain(value)) {
    return String(value).trim() ? [`- **${key}**: ${value}`] : []
  }
  if (Array.isArray(value) && value.length > 0) {
    if (value.every(isPlain)) {
      return value.join(', ').length > 80
        ? [`- **${key}**:`, ...value.map((item) => `  - ${item}`)]
        : [`- **${key}**: ${value.join(', ')}`]
    }
    return value.every(isRow) ? [`\n**${key}**\n\n${table(value)}\n`] : []
  }
  return isRow(value) ? Object.entries(value).flatMap((entry) => (isPlain(entry[1]) ? part(entry) : [])) : []
}

/** The words around the data when there are any, else the data itself as lines and tables. */
export function readableAnswer(rawText: string, data: Record<string, unknown>): string {
  const around = withoutResultBlock(rawText)
  if (around !== rawText) {
    return around
  }
  return Object.entries(data).flatMap(part).join('\n').trim() || rawText
}
