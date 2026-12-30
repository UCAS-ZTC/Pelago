// Which numbers on a slide agree with the source: rounding is fine, another number is not, however it is written.
import { describe, expect, it } from 'vitest'
import { PelagoPresentationSpecSchema } from '../../shared/pelago-presentations/pelago-presentation-schema'
import { lintPresentationSpec } from './pelago-presentation-linter'

const SOURCE = '总杯数 1,348 杯，总金额 30,186 元；周末比工作日多 65.4%；日均营业额 1,040.90 元；11月 1250 杯。'

const doubts = (bullet: string): string[] =>
  lintPresentationSpec(
    PelagoPresentationSpecSchema.parse({
      title: 'Deck',
      themeId: 'corporate-clean',
      design: { requireCitations: false },
      slides: [{ id: 's1', layout: 'summary', title: '小结', bullets: [bullet], citations: [] }]
    }),
    { sourceTexts: [{ label: 'a.md', text: SOURCE }] }
  )
    .errors.filter(({ code }) => code === 'ungrounded_number')
    .map(({ message }) => /number "([^"]+)"/.exec(message)![1]!)

describe('numbers on slides', () => {
  it.each(['卖了 1348 杯', '卖了 1,348 杯', '多 65%', '多 65.4%', '日均 1,041 元', '日均 1,040.9 元', '约 3.02 万元', '约 3.0万元', '11 月 1,250 杯'])(
    'agrees: %s',
    (bullet) => expect(doubts(bullet)).toEqual([])
  )

  it.each([
    ['卖了 1384 杯', '1384'],
    ['卖了 1,384 杯', '1,384'],
    ['多 66%', '66%'],
    ['多 65.40001%', '65.40001%'],
    ['多 65.41%', '65.41%'],
    ['日均 1,040 元', '1,040'],
    ['约 3.2 万元', '3.2'],
    ['多 65.4 倍的 77 杯', '77']
  ])('is doubted: %s', (bullet, number) => expect(doubts(bullet)).toEqual([number]))
})
