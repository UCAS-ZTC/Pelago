// Fact check for same-fact paraphrases (day/store/pronoun references and omitted date/subject)
// while still refusing changed numbers, units, directions, negations, person names, objects, and unsupported claims.
import { describe, expect, it } from 'vitest'
import { verifyClaimsDeterministically } from './pelago-grounded-artifact-builder'

function verify(source: string, claim: string) {
  return verifyClaimsDeterministically({
    title: 'Fact check paraphrase',
    producerKind: 'bot_cli',
    source: { kind: 'inline_text', label: 'source.md', text: source },
    claims: [{ extractionClass: 'fact', extractionText: claim }]
  }).verification
}

function grounded(source: string, claim: string): boolean {
  return verify(source, claim).verdict === 'verified'
}

describe('same-day, same-store, and pronoun references pass', () => {
  it.each([
    ['12 月 28 日门店共卖出 42 杯', '当天卖出 42 杯'],
    ['12 月 28 日门店共卖出 42 杯', '那天卖出 42 杯'],
    ['12 月 28 日门店共卖出 42 杯', '该日卖出 42 杯'],
    ['12 月 28 日门店共卖出 42 杯', '本店卖出 42 杯'],
    ['12 月 28 日朝阳咖啡馆共卖出 42 杯', '门店卖出 42 杯'],
    ['12 月 28 日门店共卖出 42 杯，营收 932 元', '当天本店共卖出 42 杯'],
    ['On December 28, North Cafe sold 42 cups.', 'It sold 42 cups that day.'],
    ['On December 28, North Cafe sold 42 cups.', 'That day the store sold 42 cups.'],
    ['On Dec 28, 2026, the bakery earned 932 yuan.', 'The shop earned 932 yuan on the same day.'],
    ['On March 5, Alice closed 12 deals.', 'She closed 12 deals that day.']
  ])('passes: %s / %s', (source, claim) => {
    expect(grounded(source, claim)).toBe(true)
  })
})

describe('omitting date or subject from the source passes', () => {
  it.each([
    ['12 月 28 日门店共卖出 42 杯', '卖出 42 杯'],
    ['12 月 28 日门店共卖出 42 杯', '门店共卖出 42 杯'],
    ['门店在 12 月 28 日共卖出 42 杯', '门店共卖出 42 杯'],
    ['张明于 2026 年 3 月 5 日签下 12 单合同', '张明签下 12 单合同'],
    ['On December 28, North Cafe sold 42 cups.', 'Sold 42 cups.'],
    ['On December 28, North Cafe sold 42 cups.', 'North Cafe sold 42 cups.'],
    ['The store on Dec 28 sold 42 cups.', 'The store sold 42 cups.'],
    ['Alice closed 12 deals on March 5, 2026.', 'Closed 12 deals.']
  ])('passes: %s / %s', (source, claim) => {
    expect(grounded(source, claim)).toBe(true)
  })
})

describe('changed numbers still fail', () => {
  it.each([
    ['12 月 28 日门店共卖出 42 杯', '当天卖出 24 杯', '24', '42'],
    ['12 月 28 日门店共卖出 42 杯', '12 月 29 日门店共卖出 42 杯', '29', '28'],
    ['门店在 12 月 28 日共卖出 42 杯', '门店共卖出 24 杯', '24', '42'],
    ['On December 28, North Cafe sold 42 cups.', 'It sold 24 cups that day.', '24', '42'],
    ['North Cafe sold 42 cups on December 28.', 'North Cafe sold 42 cups on December 29.', '29', '28']
  ])('rejects: %s / %s', (source, claim, claimNumber, sourceNumber) => {
    const verification = verify(source, claim)
    expect(verification.verdict).toBe('ungrounded')
    expect(verification.numberMismatches?.[0]).toMatchObject({ claimNumber, sourceNumber })
  })

  it('also rejects a moved wrong date', () => {
    expect(
      verify('On December 28, North Cafe sold 42 cups.', 'North Cafe sold 42 cups on December 29.')
        .verdict
    ).toBe('ungrounded')
  })
})

describe('changed units still fail', () => {
  it.each([
    ['12 月 28 日门店营收 932 元', '当天营收 932 美元', '932 美元', '932 元'],
    ['12 月 28 日仓库入库 5 公斤咖啡豆', '当天入库 5 克咖啡豆', '5 克', '5 公斤'],
    ['On Dec 28, the store earned 932 yuan.', 'It earned 932 USD that day.', '932 USD', '932 yuan'],
    ['On Dec 28, the shop used 5 kg of beans.', 'The store used 5 lb of beans that day.', '5 lb', '5 kg']
  ])('rejects: %s / %s', (source, claim, claimNumber, sourceNumber) => {
    const verification = verify(source, claim)
    expect(verification.verdict).toBe('ungrounded')
    expect(verification.numberMismatches?.[0]).toMatchObject({
      kind: 'unit',
      claimNumber,
      sourceNumber
    })
  })
})

describe('opposite directions still fail', () => {
  it.each([
    ['12 月 28 日门店整体销量上升 5%', '当天门店整体销量下降 5%'],
    ['12 月 28 日门店营收同比增长 12%', '当天门店营收同比减少 12%'],
    ['On Dec 28, daily store sales rose 5%.', 'That day daily store sales fell 5%.'],
    ['On Dec 28, store revenue increased by 12%.', 'Store revenue decreased by 12% that day.']
  ])('rejects: %s / %s', (source, claim) => {
    expect(verify(source, claim).verdict).toBe('ungrounded')
  })
})

describe('changed negations still fail', () => {
  it.each([
    ['12 月 28 日门店没有卖出 42 杯', '当天卖出 42 杯'],
    ['12 月 28 日门店共卖出 42 杯', '当天没有卖出 42 杯'],
    ['On Dec 28, North Cafe did not offer 42 cups of coffee.', 'It did offer 42 cups of coffee that day.'],
    ['On Dec 28, North Cafe does sell 42 cups of coffee.', 'It does not sell 42 cups of coffee that day.']
  ])('rejects with wording mismatch: %s / %s', (source, claim) => {
    const verification = verify(source, claim)
    expect(verification.verdict).toBe('ungrounded')
    expect(verification.numberMismatches?.[0]?.kind).toBe('wording')
  })

  it.each([
    ['On Dec 28, North Cafe did not sell 42 cups.', 'It sold 42 cups that day.'],
    ['On Dec 28, North Cafe sold 42 cups.', 'It did not sell 42 cups that day.']
  ])('rejects tense-shifted negation flips: %s / %s', (source, claim) => {
    expect(verify(source, claim).verdict).toBe('ungrounded')
  })
})

describe('different person names still fail', () => {
  it.each([
    ['张明负责北京门店的日常运营，共卖出 42 杯。', '李华负责北京门店的日常运营，共卖出 42 杯。', '李华', '张明'],
    ['本次合同由王芳在 3 月 5 日签署，金额 50 万元。', '本次合同由赵敏在 3 月 5 日签署，金额 50 万元。', '赵敏', '王芳'],
    ['Maria approved the budget of 500,000 USD on March 5.', 'Anna approved the budget of 500,000 USD on March 5.', 'Anna', 'Maria'],
    ['On Dec 28, Alice sold 42 cups of coffee.', 'Bob sold 42 cups of coffee that day.', 'Bob', 'Alice'],
    ['On Dec 28, Alice sold 42 cups of hot coffee.', 'The store sold 42 cups of hot coffee that day.', 'store', 'Alice']
  ])('rejects: %s / %s', (source, claim, claimNumber, sourceNumber) => {
    const verification = verify(source, claim)
    expect(verification.verdict).toBe('ungrounded')
    expect(verification.numberMismatches?.[0]).toMatchObject({
      kind: 'wording',
      claimNumber,
      sourceNumber
    })
  })

  it('does not treat "the store" as a valid reference when the source only names a person', () => {
    expect(
      verify('On Dec 28, Alice sold 42 cups of coffee.', 'The store sold 42 cups of coffee that day.')
        .verdict
    ).toBe('ungrounded')
  })
})

describe('different objects or entities still fail', () => {
  it.each([
    ['12 月 28 日门店共卖出 42 杯拿铁咖啡，营收 932 元。', '当天门店共卖出 42 杯美式咖啡，营收 932 元。', '美式', '拿铁'],
    ['12 月 28 日朝阳店共卖出 42 杯咖啡，营收 932 元。', '12 月 28 日海淀店共卖出 42 杯咖啡，营收 932 元。', '海淀', '朝阳'],
    ['The store sold 42 cups of latte on December 28.', 'The store sold 42 cups of mocha on December 28.', 'mocha', 'latte'],
    ['Apple reported quarterly revenue of 50 million USD.', 'Google reported quarterly revenue of 50 million USD.', 'Google', 'Apple'],
    ['The team delivered 15 laptops to the warehouse on Monday.', 'The team delivered 15 monitors to the warehouse on Monday.', 'monitors', 'laptops']
  ])('rejects: %s / %s', (source, claim, claimNumber, sourceNumber) => {
    const verification = verify(source, claim)
    expect(verification.verdict).toBe('ungrounded')
    expect(verification.numberMismatches?.[0]).toMatchObject({
      kind: 'wording',
      claimNumber,
      sourceNumber
    })
  })
})

describe('claims not supported by the source remain ungrounded with no mismatch detail', () => {
  it.each([
    ['12 月 28 日门店共卖出 42 杯', '当天新增 15 名付费会员'],
    ['12 月 28 日门店共卖出 42 杯', '门店下周将搬迁至新地址'],
    ['On Dec 28, North Cafe sold 42 cups.', 'The store launched a mobile loyalty app.'],
    ['On Dec 28, North Cafe sold 42 cups.', 'Staff received a holiday bonus that day.']
  ])('marks unsupported: %s / %s', (source, claim) => {
    const verification = verify(source, claim)
    expect(verification.verdict).toBe('ungrounded')
    expect(verification.numberMismatches ?? []).toEqual([])
  })
})
