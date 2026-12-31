// The first words a newcomer reads on the home and setup pages stay free of internal terms.
import { describe, expect, it } from 'vitest'
import en from './pelago-en.json'
import zh from './pelago-zh.json'
import zhHant from './pelago-zh-Hant.json'

const INTERNAL_TERMS =
  /HEARTBEAT|Token|100\s*%|\bCLI\b|supervised|baseline|subordinate|evidence|bubble|harvest|冒泡|收割|事件驱动|事件驅動|监管|監管|基线|基線|工作重心|金字塔|结单|結單|证据|證據|准则|準則/i

function firstUseWords(catalog: typeof zh | typeof zhHant): string[] {
  return [
    catalog.ztc.onboarding.step1.subtitle,
    catalog.ztc.onboarding.focus.teamDesc
  ]
}

function sharedWords(catalog: typeof en | typeof zh | typeof zhHant): string[] {
  return [
    catalog.pelago.home.askChief.capsulePlaceholder,
    catalog.pelago.home.askChief.noChiefCapsule,
    catalog.pelago.home.askChief.pausedCapsule,
    catalog.pelago.onboarding.step2.subtitle,
    catalog.w35.quickInit.title,
    catalog.w35.quickInit.desc
  ]
}

describe('first-use words', () => {
  it.each([
    ['en', sharedWords(en)],
    ['zh', [...sharedWords(zh), ...firstUseWords(zh)]],
    ['zh-Hant', [...sharedWords(zhHant), ...firstUseWords(zhHant)]]
  ])('%s', (_language, words) => {
    for (const text of words) {
      expect(text).toBeTruthy()
      expect(text).not.toMatch(INTERNAL_TERMS)
    }
  })
})
