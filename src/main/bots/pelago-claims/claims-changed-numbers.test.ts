import { describe, expect, it } from 'vitest'
import { changedNumbersIn, piecesAskedFor, staleNumbers } from './claims-changed-numbers'

const CHANGE = '\u5bf9\u4e86\uff0c\u4eba\u6570\u6539\u6210 60 \u4eba\uff0c\u5206 6 \u7ec4\uff0c\u5176\u4ed6\u4e0d\u53d8\u3002'
const PEOPLE = { what: 'people', now: 60 }

describe('a number the owner changes', () => {
  it.each([
    [CHANGE, [PEOPLE, { what: 'groups', now: 6 }]],
    ['\u4ece 40 \u4eba\u6539\u6210 60 \u4eba', [{ ...PEOPLE, was: 40 }]],
    ['\u4eba\u6570\u7531 40 \u6539\u4e3a 60 \u4eba', [{ ...PEOPLE, was: 40 }]],
    ['\u4eba\u6578\u6539\u70ba 60 \u4eba', [PEOPLE]],
    ['We are now 60 people in 6 groups.', [PEOPLE, { what: 'groups', now: 6 }]],
    // No change, or of something else.
    ['\u5e2e\u6211\u51c6\u5907 40 \u4eba\u7684\u6d3b\u52a8', []],
    ['\u6bcf\u7ec4\u6539\u6210 8 \u4eba', []],
    ['\u7b2c 3 \u7ec4\u7684\u65f6\u95f4\u6539\u6210 20 \u5206\u949f', []],
    ['\u9884\u7b97\u6539\u6210 1000 \u5143', []]
  ])('%s', (words, changes) => {
    expect(changedNumbersIn(words)).toEqual(changes)
  })
})

describe('a file that still holds the old number', () => {
  const stale = (...texts: string[]) => staleNumbers(changedNumbersIn(CHANGE), texts.map((text, index) => ({ name: `${index}.md`, text })))

  it('company137: the notice says 40, the others were put right', () => {
    expect(
      stale('\u6d3b\u52a8\u5305\u542b\u5206\u7ec4\u8ba8\u8bba\uff0c\u9884\u8ba140\u4eba\u53c2\u52a0\u3002', '\u5206 6 \u7ec4\uff0c\u6bcf\u7ec4 10 \u4eba\uff0c\u5171 60 \u4eba', '\u6905\u5b50\t44\t\u542b4\u628a\u5907\u7528')
    ).toEqual([{ name: '0.md', words: '\u9884\u8ba140\u4eba\u53c2\u52a0', has: 40, wants: 60 }])
  })

  it('also in a table, in traditional characters, and where only half was put right', () => {
    expect(stale('\u9884\u8ba1\u4eba\u6570\t40')).toMatchObject([{ has: 40 }])
    expect(stale('\u9810\u8a08 40 \u4eba\uff0c\u5206 4 \u7d44\u8a0e\u8ad6')).toMatchObject([{ has: 40, wants: 60 }, { has: 4, wants: 6 }])
    expect(stale('\u9650 60 \u4eba\uff0c\u5206 6 \u7ec4\u3002\u539f\u5b9a 40 \u4eba\u3002', '\u9884\u8ba1 40 \u4eba')).toMatchObject([{ name: '0.md' }, { name: '1.md' }])
  })

  it.each([
    ['numbers of each group and of helpers', '\u6bcf\u7ec4 10 \u4eba\uff0c\u5de5\u4f5c\u4eba\u5458 5 \u4eba\uff0c10 \u4eba\u4e00\u7ec4\uff0c\u7b2c 4 \u7ec4\u5148\u5206\u4eab'],
    ['files that do not agree on an old number', '\u4e0a\u6b21 35 \u4eba\uff0c\u8fd9\u6b21 40 \u4eba'],
    ['no number at all', '\u540d\u989d\u6709\u9650\uff0c\u8bf7\u63d0\u524d\u62a5\u540d'],
    ['the new one', '\u9650 60 \u4eba\uff0c\u5206 6 \u7ec4']
  ])('says nothing of %s', (_what, text) => {
    expect(stale(text)).toEqual([])
  })
})

it('counts the things asked for only where the owner does', () => {
  expect(piecesAskedFor('\u6e05\u5355\u3001\u6d41\u7a0b\u8868\u3001\u901a\u77e5\u3002\u4e09\u6837\u4e1c\u897f\u8981\u80fd\u76f4\u63a5\u7528\u3002')).toEqual({ count: 3, words: '\u4e09\u6837\u4e1c\u897f' })
  expect(piecesAskedFor('\u5199\u4e24\u4efd\u6587\u4ef6\uff0c\u9644 3 \u4efd\u6750\u6599')).toBeNull()
  expect(piecesAskedFor('\u5199\u4e00\u5219\u901a\u77e5')).toBeNull()
})
