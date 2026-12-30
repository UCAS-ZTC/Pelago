// A criterion may be called checked only when something really answered it; calling it so by mistake hides a gap.
import { describe, expect, it } from 'vitest'
import { findUncheckedCriteriaClauses } from './pelago-deliverable-criteria-match'
import type { PelagoDeliverableFileFact } from './pelago-deliverable-file-facts'

const file = { path: 'C:/x/a', name: 'a', readable: true, sha256: 'a'.repeat(64) }
const word = {
  ...file,
  kind: 'docx',
  docx: { pagesSummary: '1 page', pagesSource: 'word_exact', layoutSummary: 'A4', images: 1, bodyWords: 9, wordCountSummary: '9 words' }
} as PelagoDeliverableFileFact
const excel = {
  ...file,
  kind: 'xlsx',
  xlsx: { sheets: [], totalSheetCount: 1, formulaCount: 3, errorCellCount: 0, totals: ['Total 5'] }
} as unknown as PelagoDeliverableFileFact

const open = (criteria: string, checks: string[] = []) =>
  findUncheckedCriteriaClauses({
    acceptanceCriteria: criteria,
    positiveCheckTexts: checks,
    currentFacts: [word, excel]
  }).unmatched

describe('which criteria nobody has checked yet', () => {
  it.each(['一页', '只有一页', '不超过 2 页', '全文控制在一页以内', 'one page', 'at most 2 pages', 'The document is one page long.', '公式没有报错'])(
    'takes the measured number as the answer to "%s"',
    (criterion) => expect(open(criterion)).toEqual([])
  )

  it.each([
    '页脚要有页码',
    '第 2 页放门店照片',
    '合计和订单系统一致',
    '正文 12 号字，1.5 倍行距',
    'page numbers in the footer',
    'totals agree with the orders',
    'one page per shop'
  ])('leaves "%s" open, whatever was measured', (criterion) => expect(open(criterion)).toEqual([criterion]))

  it('takes the words of a check only when they answer most of the criterion', () => {
    expect(open('合计和订单系统一致', ['合计已和订单系统核对，一致'])).toEqual([])
    expect(open('标题居中，正文 12 号字，1.5 倍行距', ['标题和正文都看过'])).toHaveLength(1)
  })
})
