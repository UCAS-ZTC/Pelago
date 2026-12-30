import { describe, expect, it } from 'vitest'
import en from '../../../../shared/i18n/pelago-en.json'
import zh from '../../../../shared/i18n/pelago-zh.json'
import zhHant from '../../../../shared/i18n/pelago-zh-Hant.json'
import type { Translate } from '@/i18n/use-translate'
import { type AskChiefStarter, askChiefStartersInEveryLanguage } from './pelago-ask-chief-starters'
import { deriveAskChiefDirectiveTitle } from './pelago-ask-chief-title'

const catalogs: Record<string, unknown> = { en, zh, 'zh-Hant': zhHant }

/** Reads the shipped catalogs, so a starter reworded there is tested as reworded. */
const translate: Translate = (key, _fallback, options) => {
  let node: unknown = catalogs[String(options?.lng)]
  for (const part of key.split('.')) {
    node = typeof node === 'object' && node !== null ? Reflect.get(node, part) : undefined
  }
  if (typeof node !== 'string') {
    throw new Error(`${String(options?.lng)} has no words for ${key}`)
  }
  return node
}

const starters = askChiefStartersInEveryLanguage(translate)
const title = (text: string): string => deriveAskChiefDirectiveTitle(text, starters)
const isChinese = (starter: AskChiefStarter): boolean => /\p{Script=Han}/u.test(starter.prompt)
const cases = starters.map((starter): [string, AskChiefStarter] => [starter.prompt, starter])

describe('task title from a starter sentence', () => {
  it('knows every starter in all three languages', () => {
    expect(new Set(starters.map((starter) => starter.prompt)).size).toBe(18)
    expect(starters.every((starter) => /[:\uFF1A]\s?$/u.test(starter.titleLead))).toBe(true)
  })

  it.each(cases)('%s', (_prompt, starter) => {
    const short = isChinese(starter)
      ? '介绍冬天新推出的三款热饮'
      : 'three new hot drinks for winter'
    expect(title(`${starter.prompt}${short}`)).toBe(`${starter.titleLead}${short}`)
    expect(title(`${starter.prompt.trimEnd()}\n\n${short}\nmore`)).toBe(
      `${starter.titleLead}${short}`
    )
    const long = isChinese(starter)
      ? '介绍冬天新推出的三款热饮，写清楚每一款的口味、价格和适合的客人，再加一段给老顾客的问候，最后附上门店的营业时间和地址'
      : 'three new hot drinks for winter with taste, price and the guests they suit, and a greeting for regulars'
    const longTitle = title(`${starter.prompt}${long}`)
    expect(Array.from(longTitle).length).toBeLessThanOrEqual(54)
    expect(longTitle.startsWith(`${starter.titleLead}${long.slice(0, 12)}`)).toBe(true)
    expect(longTitle.endsWith('…')).toBe(true)
    expect(title(starter.prompt)).toBe(starter.label)
  })

  it('names the matter the way a reader would', () => {
    expect(title('请帮我写一份文档，主题是：介绍冬天新推出的三款热饮')).toBe(
      '写文档：介绍冬天新推出的三款热饮'
    )
    expect(
      title(
        'Please plan my week and list what to do first each day. I need to finish: the tax forms'
      )
    ).toBe('Week plan: the tax forms')
  })
})

describe('task title from other words', () => {
  it('keeps one short line as it is', () => {
    expect(title('  整理会议室  ')).toBe('整理会议室')
    expect(title('整理会议室\n下午三点前')).toBe('整理会议室')
    expect(title('   ')).toBe('')
  })

  it.each([
    [
      '请按下面三点整理这份材料：\n1. 先列出问题\n2. 再写办法',
      '请按下面三点整理这份材料：1. 先列出问题'
    ],
    ['Do these for me:\n\nbook a room', 'Do these for me: book a room'],
    ['周会：\n准备：\n三页幻灯片', '周会：准备：三页幻灯片']
  ])('goes on after a colon: %s', (text, expected) => {
    expect(title(text)).toBe(expected)
  })

  it('does not stop a long line at a colon', () => {
    const long = title(
      '整理上个季度的销售数据：把华东、华南和西南三个区域的数字放在一张表里，标出和去年相比变化最大的五个城市并说明原因'
    )
    expect(long).toMatch(/^整理上个季度的销售数据：把华东、.*…$/u)
    expect(Array.from(long).length).toBeLessThanOrEqual(54)
    expect(title(`${'很'.repeat(20)}要求如下：（一）${'写'.repeat(60)}`)).not.toMatch(/[:：]$/u)
    expect(title(`${'很'.repeat(52)}：${'写'.repeat(60)}`)).toBe(`${'很'.repeat(52)}…`)
  })

  it('still ends a long line at the first sentence, and never inside a word', () => {
    expect(title(`把会议室整理好再订午饭。${'然后把所有人的意见收集起来'.repeat(5)}`)).toBe(
      '把会议室整理好再订午饭'
    )
    expect(
      title('Prepare the quarterly report for the board with all regional numbers included')
    ).toBe('Prepare the quarterly report for the board with all…')
  })

  it('says that a password stood there, without its code', () => {
    expect(title('203.0.113.7:22:deploy:〔密码 k3f9a2b7〕 登记一下')).toBe('203.0.113.7:22:deploy:密码 登记一下')
  })
})
