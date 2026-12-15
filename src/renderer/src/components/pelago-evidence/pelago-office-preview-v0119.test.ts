// Unit tests for v0.1.19 Office preview models (XLSX exact row numbers & DOCX single-tab paragraph protection).
import { describe, expect, it } from 'vitest'
import { parseDocxBlocksForPreview } from './pelago-office-doc-preview-model'
import { parseXlsxSheetsForPreview } from './pelago-office-preview-model'

describe('v0.1.19 Office Rich Preview Model Fixes', () => {
  it('preserves exact Excel row numbers across blank gaps in XLSX preview', () => {
    const blankGap = Array.from({ length: 10 }, () => '')
    const formatted = ['=== Sheet: PnL ===', 'Metric\tValue', ...blankGap, 'EBITDA\t420'].join('\n')
    const { sheets } = parseXlsxSheetsForPreview(formatted)
    expect(sheets).toHaveLength(1)
    expect(sheets[0]!.rows.find((r) => r.rowNumber === 12)?.cells).toEqual(['EBITDA', '420'])
  })

  it('does not misclassify single-tab narrative lines as tables while keeping multi-row tables intact', () => {
    const { blocks } = parseDocxBlocksForPreview(
      'Section 1\tIntroduction narrative with a single tab.\n\nColA\tColB\n10\t20\n30\t40'
    )
    expect(blocks[0]?.kind).toBe('paragraph')
    expect(blocks[1]?.kind).toBe('table')
  })
})
