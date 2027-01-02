// @vitest-environment happy-dom
// The mark above a result, and its words being the same in the window and in what the host writes.
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import en from '../../../../shared/i18n/pelago-en.json'
import zh from '../../../../shared/i18n/pelago-zh.json'
import zhHant from '../../../../shared/i18n/pelago-zh-Hant.json'
import {
  CLAIMS_HOST_WORDS,
  claimsMarkHostWords,
  claimsMarkOfResult,
  claimsMarkWords
} from '../../../../shared/ztc-bots/pelago-claims-mark'
import { PelagoClaimsMarkNote } from './PelagoClaimsMarkNote'

afterEach(cleanup)

const MARK = { missing: ['a.txt', 'b.txt'], untouched: [], work: 'none' as const, toolsNotUsed: [] }

it('says what does not fit, and nothing without a mark', () => {
  const { container, rerender } = render(<PelagoClaimsMarkNote mark={MARK} />)
  expect(container.textContent).toContain('a.txt, b.txt')
  expect(container.textContent).toContain('No record of work')
  rerender(<PelagoClaimsMarkNote mark={null} />)
  expect(container.innerHTML).toBe('')
})

it('has the same words on the card and in the window', () => {
  const plain = (catalog: object): Record<string, string> =>
    Object.fromEntries(
      Object.entries((catalog as { pelago: { claims: Record<string, string> } }).pelago.claims).map(([key, words]) => [`pelago.claims.${key}`, words])
    )
  expect(CLAIMS_HOST_WORDS).toEqual({ zh: plain(zh), 'zh-Hant': plain(zhHant) })
  const unfit = [
    { name: 'a.md', what: 'length' as const, unit: 'characters' as const, has: 125, wants: 100, words: '100 字以内' },
    { name: 'a.md', what: 'length' as const, unit: 'words' as const, has: 125, wants: 100, words: 'within 100 words' },
    { name: 'b.docx', what: 'pages' as const, has: 2, wants: 1, words: '一页' },
    { name: 'c.xlsx', what: 'formulas' as const, words: '用公式' },
    { name: 'a.md', what: 'note' as const, words: '字数统计' }
  ]
  const all = { ...MARK, untouched: ['c.txt'], toolsNotUsed: ['x'], unfit }
  expect(claimsMarkOfResult(JSON.stringify({ claimsMark: { unfit } }))).toMatchObject({ unfit, missing: [] })
  expect(claimsMarkHostWords({ ...MARK, missing: [], work: null, unfit }, 'zh')).toEqual([
    'a.md：125 字，要求不超过 100 字',
    'a.md：125 词，要求不超过 100 词',
    'b.docx：2 页，要求不超过 1 页',
    'c.xlsx：要求使用公式，表格中没有公式',
    'a.md：文件中留有制作说明“字数统计”'
  ])
  const both = [all, { ...all, work: 'failed' as const }].flatMap((mark) => claimsMarkWords((key, english) => `${plain(en)[key] === english}`, mark))
  expect(both).toEqual(both.map(() => 'true'))
  expect(claimsMarkHostWords(MARK, 'zh-Hant')).toEqual(['未找到報告中的檔案：a.txt、b.txt', '無操作記錄，請核對'])
})

it('reads only a mark that the host could have written', () => {
  expect(claimsMarkOfResult(JSON.stringify({ claimsMark: MARK }))).toEqual(MARK)
  expect(claimsMarkOfResult(JSON.stringify({ claimsMark: { missing: 'a', work: 'bad' } }))).toBeNull()
  expect(claimsMarkOfResult('{"claimsMark"')).toBeNull()
  expect(claimsMarkOfResult(null)).toBeNull()
})
