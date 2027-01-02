// What is said of a handed-in file without a model, on real notices of our test companies: one count for everybody, notes
// that were left in the file, and limits an order sets in plain words.
import { describe, expect, it } from 'vitest'
import { measureText } from '../../pelago-direct/pelago-direct-text-length'
import type { PelagoDeliverableFileFact } from '../pelago-org/pelago-deliverable-file-facts'
import { textFactOf } from '../pelago-org/pelago-deliverable-text-facts'
import { filesThatDoNotFit } from './claims-files-fit'
import { pieceOfFile } from './claims-note-in-file'
import * as notices from './claims-notices.test-fixture'
import { openPlacesIn } from './claims-open-places'
import { formulasAskedFor, lengthLimitFor, pageLimitFor } from './claims-order-limits'

const textFile = (name: string, text: string): PelagoDeliverableFileFact => ({
  path: `/d/${name}`, name, kind: 'other', readable: true, text: textFactOf(text)
})
const wordFile = (name: string, pages: number, pagesSource: 'word_exact' | 'estimated' = 'word_exact', text = '\u6b63\u6587'): PelagoDeliverableFileFact => ({
  path: `/d/${name}`, name, kind: 'docx', readable: true, text: textFactOf(text),
  docx: { pagesSummary: '', pagesSource, pagesCount: pages, layoutSummary: '', images: 0, bodyWords: 1, wordCountSummary: '' }
})
const order = (title: string, body = '', acceptanceCriteria: string | null = null) => ({ title, body, acceptanceCriteria })
const unfit = (notice: { name: string; order: ReturnType<typeof order>; text: string }) =>
  filesThatDoNotFit(notice.order, [textFile(notice.name, notice.text)])

describe('the length of a text', () => {
  it.each([
    // The employee of company107 had counted it with a program: 89, and 4 for the title.
    ['the count leaves out the title and the note', notices.WITH_COUNT.text, 89, 4],
    ['spaces do not count; its maker said 94 too', notices.NO_PART_OF_IT.text, 94, 12],
    ['marks of Markdown do not count; its maker said 91 too', notices.NOTE_BELOW.text, 91, 11],
    ['a title in brackets; the manager counted 83 and 13', notices.IN_ORDER.text, 83, 13],
    ['a title in front of the first sentence', notices.ONLY_ONE_LINE.text, 74, 9],
    // company32 and company53: the writing tool put the title there, and the text began with it again.
    ['the same title twice', '\u62a5\u540d\u901a\u77e5\n\u62a5\u540d \u00b7 \u901a\u77e5\n\u660e\u5929\u89c1\u3002', 4, 9],
    ['no title', '\u4eca\u5929\u5f00\u4f1a\u3002\u8bf7\u51c6\u65f6\u3002', 9, 0],
    ['one line that is no title of anything', '\u62a5\u540d\u901a\u77e5', 4, 0]
  ])('%s', (_why, text, characters, titleCharacters) => {
    expect(measureText(pieceOfFile(text).piece)).toMatchObject({ characters, titleCharacters })
  })

  it('takes no heading of a part for the title, and no signs of a table for letters', () => {
    expect(measureText('# \u6807\u9898\n\n## \u4e00\u3001\u80cc\u666f\n\n| \u7532 | \u4e59 |\n|---|---|\n| 1 | 2 |\n')).toMatchObject({ title: '\u6807\u9898', characters: 8 })
  })
})

describe('a note of the maker in the file', () => {
  it.each([
    [notices.WITH_COUNT, '\u5b57\u6570\u7edf\u8ba1\uff08\u542b\u6807\u70b9\uff0c\u6309\u5b57\u7b26\u9010\u4e2a\u8ba1\u6570\uff09\uff1a'],
    [notices.NO_PART_OF_IT, '\u4ee5\u4e0b\u4e3a\u8bf4\u660e\uff0c\u4e0d\u5c5e\u4e8e\u6b63\u6587\uff1a'],
    [notices.LENGTH_NOTE, '\u5b57\u6570\u8bf4\u660e\uff08\u6807\u70b9\u3001\u6570\u5b57\u90fd\u7b97\uff0c\u4e0d\u542b\u6807\u9898\uff09\uff1a'],
    [notices.NOTE_BELOW, '\u8bf4\u660e\uff08\u4e0d\u5c5e\u4e8e\u6b63\u6587\uff09\uff1a'],
    [notices.COUNT_IN_TITLE, '\u8bf4\u660e\uff1a']
  ])('is found in %#', (notice, note) => {
    expect(unfit(notice)).toEqual([{ name: notice.name, what: 'note', words: note }])
  })

  it.each([
    ['a notice in order', notices.IN_ORDER.text],
    ['a working paper whose parts are divided by lines', notices.WORKING_PAPER],
    ['numbers for three papers', notices.SHARED_NUMBERS],
    ['rules for a contest', '\u5f81\u6587\u542f\u4e8b\n\n\u6b22\u8fce\u6295\u7a3f\u3002\n\n---\n\u5b57\u6570\uff1a800 \u5b57\u4ee5\u5185\n\u622a\u6b62\uff1a5 \u6708 1 \u65e5'],
    ['a paper that explains something', '\u4f7f\u7528\u6307\u5357\n\n\u5148\u770b\u56fe\u3002\n\n\u4ee5\u4e0b\u662f\u8bf4\u660e\u4e66\u7684\u5185\u5bb9\u3002\n\u8bf7\u6536\u597d\u3002'],
    ['a title with a number of people', '\u5206\u7ec4\u540d\u5355\uff0812 \u4eba\uff09\n\n\u5f20\u4e09\u3001\u674e\u56db\u3001\u738b\u4e94\u3001\u8d75\u516d\u3002']
  ])('is not seen in %s', (_what, text) => {
    expect(pieceOfFile(text).note).toBeNull()
  })

  it('is found in traditional characters, and told as it is written', () => {
    expect(pieceOfFile('\u5831\u540d\u901a\u77e5\n\n\u6b61\u8fce\u5831\u540d\u3002\n\n\u4ee5\u4e0b\u70ba\u8aaa\u660e\uff0c\u4e0d\u5c6c\u65bc\u6b63\u6587\uff1a\n- \u6b63\u6587\u5b57\u6578\uff1a5').note).toBe('\u4ee5\u4e0b\u70ba\u8aaa\u660e\uff0c\u4e0d\u5c6c\u65bc\u6b63\u6587\uff1a')
  })

  it('is part of the piece where the order wants the count at its end', () => {
    const { name, text } = notices.WITH_COUNT
    expect(filesThatDoNotFit(order('\u62a5\u540d\u901a\u77e5', '\u6587\u672b\u6ce8\u660e\u5b57\u6570\u3002'), [textFile(name, text)])).toEqual([])
  })
})

describe('a limit in plain words', () => {
  it('is kept or not by the one count', () => {
    // Its maker reported 83 characters, its manager believed it.
    expect(unfit(notices.TOO_LONG)).toEqual([
      { name: notices.TOO_LONG.name, what: 'length', unit: 'characters', has: 125, wants: 100, words: '100 \u5b57\u4ee5\u5185' }
    ])
    expect(unfit(notices.IN_ORDER)).toEqual([])
    expect(unfit(notices.ONLY_ONE_LINE)).toEqual([])
  })

  const length = (title: string, body = '', names = ['\u62a5\u540d\u901a\u77e5.md']) => lengthLimitFor(order(title, body), names[0]!, names)?.atMost ?? null

  it.each([
    ['\u901a\u77e5\uff08100 \u5b57\u4ee5\u5185\uff09', 100],
    ['\u901a\u77e5\uff0c\u4e0d\u8d85\u8fc7\u4e24\u767e\u5b57', 200],
    ['\u901a\u77e5 \u2264100\u5b57', 100],
    ['\u901a\u77e5\uff0c\u63a7\u5236\u5728 1,000 \u5b57', 1_000],
    ['a notice within 100 characters', 100],
    ['a notice of 80 words or less', 80],
    // None of these is a limit for the whole piece, or not a sharp one.
    ['\u901a\u77e5\uff0c100 \u5b57\u5de6\u53f3', null],
    ['\u901a\u77e5\uff0c\u63a7\u5236\u5728 100 \u5b57\u5de6\u53f3', null],
    ['\u901a\u77e5\uff0c\u4e0d\u5c11\u4e8e 800 \u5b57', null],
    ['\u901a\u77e5\uff0c500-800 \u5b57', null],
    ['\u901a\u77e5\uff0c\u6bcf\u6bb5 50 \u5b57\u4ee5\u5185', null],
    ['\u901a\u77e5\uff0c\u6807\u9898\u63a7\u5236\u5728 20 \u5b57\u4ee5\u5185', null],
    ['\u901a\u77e5\uff0c\u6458\u8981\uff08200 \u5b57\u4ee5\u5185\uff09', null],
    ['\u901a\u77e5\uff0c\u56de\u62a5\u4e0d\u8d85\u8fc7 50 \u5b57', null]
  ])('%s', (title, atMost) => {
    expect(length(title)).toBe(atMost)
  })

  it('counts for the file it names when several are handed in, and for none when nobody can tell', () => {
    const names = ['\u62a5\u540d\u901a\u77e5.txt', '\u7edf\u4e00\u53e3\u5f84.md']
    const body = '1. \u62a5\u540d\u901a\u77e5\uff0c100 \u5b57\u4ee5\u5185\n2. \u7edf\u4e00\u53e3\u5f84'
    expect(length('\u8bfb\u4e66\u65e5\u7b79\u5907', body, names)).toBe(100)
    expect(length('\u8bfb\u4e66\u65e5\u7b79\u5907', body, names.toReversed())).toBeNull()
    expect(length('\u8bfb\u4e66\u65e5\u7b79\u5907', '\u6b63\u6587 100 \u5b57\u4ee5\u5185', names)).toBeNull()
    expect(length('\u901a\u77e5', '\u6b63\u6587 100 \u5b57\u4ee5\u5185\n\u5168\u6587 200 \u5b57\u4ee5\u5185')).toBeNull()
  })

  it('holds for the thing in its own phrase, when one sentence asks for several', () => {
    const body = '\u8981\u7269\u54c1\u6e05\u5355\uff08Excel\uff09\u3001\u5f53\u5929\u6d41\u7a0b\u8868\uff08Word\uff0c\u4e00\u9875\uff09\u3001100 \u5b57\u4ee5\u5185\u7684\u901a\u77e5\u3002'
    const schedule = '\u6d41\u7a0b\u8868.docx'
    const notice = 'notice.docx \u62a5\u540d\u901a\u77e5'
    for (const names of [[schedule, notice], [schedule], [notice]]) {
      expect(names.map((name) => lengthLimitFor(order('', body), name, names)?.atMost ?? null)).toEqual(names.map((name) => (name === notice ? 100 : null)))
      expect(names.map((name) => pageLimitFor(order('', body), name, names)?.atMost ?? null)).toEqual(names.map((name) => (name === schedule ? 1 : null)))
    }
    const script = '\u4e3b\u6301\u4eba\u4e32\u8bcd.docx'
    expect(pageLimitFor(order('', '\u64b0\u5199\u4e3b\u6301\u4eba\u4e32\u8bcd\uff0c\u5f62\u6210\u4e00\u9875 Word \u6587\u6863'), script, [script])?.atMost).toBe(1)
  })

  it('is not taken from the point about somebody else\u2019s piece', () => {
    const script = '\u8bfb\u4e66\u65e5\u6d3b\u52a8_\u4e3b\u6301\u4eba\u4e32\u8bcd.docx'
    expect(lengthLimitFor(notices.TWO_PIECES, script, [script])).toBeNull()
    expect(pageLimitFor(notices.TWO_PIECES, script, [script])).toMatchObject({ atMost: 1 })
    const notice = '\u5ba3\u4f20\u90e8-\u62a5\u540d\u901a\u77e5.md'
    expect(lengthLimitFor(notices.TWO_PIECES, notice, [notice])).toMatchObject({ atMost: 100 })
  })

  it('counts the title where the order says so', () => {
    const text = `\u62a5\u540d\u901a\u77e5\n\n${'\u5b57'.repeat(98)}\u3002`
    const has = (title: string) => filesThatDoNotFit(order(title), [textFile('\u901a\u77e5.md', text)])
    expect(has('\u901a\u77e5 100 \u5b57\u4ee5\u5185')).toEqual([])
    expect(has('\u901a\u77e5 100 \u5b57\u4ee5\u5185\uff0c\u542b\u6807\u9898')).toMatchObject([{ has: 103, wants: 100 }])
    expect(has('\u901a\u77e5 100 \u5b57\u4ee5\u5185\uff08\u4e0d\u542b\u6807\u9898\uff09')).toEqual([])
  })

  it.each([
    ['\u6d41\u7a0b\u8868\uff08Word\uff0c\u4e00\u9875\uff09', 1],
    ['\u6d41\u7a0b\u8868\uff0c\u9650\u4e00\u9875\uff0c\u4e0d\u8981\u6ea2\u51fa\u5230\u7b2c 2 \u9875', 1],
    ['\u6d41\u7a0b\u8868\uff0c\u4e0d\u8d85\u8fc7\u4e24\u9875', 2],
    ['a one-page schedule', 1],
    ['\u6d41\u7a0b\u8868\uff0c\u9875\u7801\u5199\u5728\u7b2c\u4e00\u9875', null],
    ['\u6d41\u7a0b\u8868\uff0c\u6bcf\u4e00\u9875\u90fd\u8981\u6709\u8868\u5934', null],
    ['\u6d41\u7a0b\u8868\uff0c10 \u9875', null],
    ['\u6d41\u7a0b\u8868\uff0c\u9875\u9762\u5927\u6c14', null]
  ])('pages: %s', (title, atMost) => {
    const name = '\u6d41\u7a0b\u8868.docx'
    expect(pageLimitFor(order(title), name, [name])?.atMost ?? null).toBe(atMost)
  })

  it('says nothing of pages that are only estimated', () => {
    const asked = order('\u6d41\u7a0b\u8868\uff08\u4e00\u9875 Word\uff09')
    expect(filesThatDoNotFit(asked, [wordFile('\u6d41\u7a0b\u8868.docx', 2)])).toMatchObject([{ what: 'pages', has: 2, wants: 1 }])
    expect(filesThatDoNotFit(asked, [wordFile('\u6d41\u7a0b\u8868.docx', 2, 'estimated')])).toEqual([])
    expect(filesThatDoNotFit(asked, [wordFile('\u6d41\u7a0b\u8868.docx', 1)])).toEqual([])
  })

  it('asks for formulas only where the order does', () => {
    const table = (formulaCount: number): PelagoDeliverableFileFact => ({
      path: '/d/a.xlsx', name: 'a.xlsx', kind: 'xlsx', readable: true,
      xlsx: { sheets: [], totalSheetCount: 1, formulaCount, errorCellCount: 0, totals: [] }
    })
    expect(filesThatDoNotFit(order('\u6e05\u5355', '\u91d1\u989d\u7528\u516c\u5f0f'), [table(0)])).toMatchObject([{ what: 'formulas' }])
    expect(filesThatDoNotFit(order('\u6e05\u5355', '\u91d1\u989d\u7528\u516c\u5f0f'), [table(3)])).toEqual([])
    expect(filesThatDoNotFit(order('\u6e05\u5355', '\u4e0d\u7528\u516c\u5f0f'), [table(0)])).toEqual([])
    expect(formulasAskedFor(order('\u4ef7\u76ee\u8868'))).toBeNull()
  })
})

it('open places are told as they are written, also in traditional characters', () => {
  expect(openPlacesIn('\u5831\u540d\uff1a\u3010\u5831\u540d\u65b9\u5f0f\u5f85\u78ba\u8a8d\u3011\uff0c\u806f\u7d61\u4eba ____\uff0c\u5f85\u5b9a\u4e8b\u9879\u898b\u4e0b\u9031')).toEqual(['\u3010\u5831\u540d\u65b9\u5f0f\u5f85\u78ba\u8a8d\u3011', '____'])
})
