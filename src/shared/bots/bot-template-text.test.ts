import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mergeLocaleCatalogWithOverlay } from '../i18n/pelago-locale-overlay-apply'
import { BOT_TEMPLATES } from './bot-templates'
import { BOT_TEMPLATE_SKILL_LINES } from './bot-template-view'
import { botTemplateBotName, botTemplatePartWords, botTemplateTextKeys } from './bot-template-text'

// Why: en.json's value is what English renders, so a template edit must land in both catalogs too.
describe('template words in the English catalogs', () => {
  const expected = Object.fromEntries([
    ...BOT_TEMPLATES.flatMap(botTemplateTextKeys).map(([key, english]) => [
      `templates.${key}`,
      english
    ]),
    ...Object.entries(BOT_TEMPLATE_SKILL_LINES).map(([skill, english]) => [
      `templateSkills.lines.${skill}`,
      english
    ])
  ])

  const catalogWords = (catalog: string): Record<string, string> => {
    const bots = JSON.parse(readFileSync(join(process.cwd(), catalog), 'utf8')).bots
    const words: Record<string, string> = {}
    const walk = (node: unknown, path: string): void => {
      if (typeof node === 'string') {
        words[path] = node
      } else if (node && typeof node === 'object') {
        for (const [key, child] of Object.entries(node)) {
          walk(child, `${path}.${key}`)
        }
      }
    }
    // Every template subtree, so a removed or renamed template's leftover words fail too.
    for (const [id, node] of Object.entries(bots.templates ?? {})) {
      if (node && typeof node === 'object' && id !== 'category') {
        walk(node, `templates.${id}`)
      }
    }
    walk(bots.templateSkills?.lines, 'templateSkills.lines')
    return words
  }

  it.each(['src/renderer/src/i18n/locales/en.json', 'mobile/src/i18n/locales/en.json'])(
    '%s holds exactly the templates’ English',
    (catalog) => {
      expect(catalogWords(catalog)).toEqual(expected)
    }
  )
})

// A translator over the shipped zh catalog, as i18next resolves it: the catalog value, else the fallback.
const zh = JSON.parse(
  readFileSync(join(process.cwd(), 'src/renderer/src/i18n/locales/zh.json'), 'utf8')
)
const zhWords = new Map<string, string>()
const flatten = (node: unknown, path: string): void => {
  if (typeof node === 'string') {
    zhWords.set(path, node)
  } else if (node && typeof node === 'object') {
    for (const [key, child] of Object.entries(node)) {
      flatten(child, path ? `${path}.${key}` : key)
    }
  }
}
flatten(zh, '')
const tZh = (key: string, fallback: string, values: Record<string, unknown> = {}): string =>
  (zhWords.get(key) ?? fallback).replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match
  )
const standup = BOT_TEMPLATES.find((template) => template.id === 'standup')!

describe('a template in Chinese', () => {
  it('names the new bot in Chinese, free among the bots already there', () => {
    expect(botTemplateBotName(standup, [], tZh)).toBe(zh.bots.templates.standup.name)
    expect(botTemplateBotName(standup, [zh.bots.templates.standup.name], tZh)).toBe(
      `${zh.bots.templates.standup.name} 2`
    )
  })

  it('lists its skills, automations and schedules in Chinese', () => {
    const template = BOT_TEMPLATES.find((entry) => entry.id === 'pr-review')!
    const words = botTemplatePartWords(template, tZh)
    const own = zh.bots.templates['pr-review']
    expect(words.skills).toEqual([
      {
        skill: 'pr-review-checklist',
        name: `${zh.bots.templateSkills.prReviewChecklist}（pr-review-checklist）`,
        line: zh.bots.templateSkills.lines['pr-review-checklist']
      }
    ])
    expect(words.events).toEqual([
      {
        id: 'review-requested',
        trigger: own.events['review-requested'].trigger,
        action: own.events['review-requested'].action
      }
    ])
    expect(botTemplatePartWords(standup, tZh).schedules).toEqual(
      standup.schedules.map((schedule) => ({
        id: schedule.id,
        when: zh.bots.templates.standup.schedules[schedule.id].when,
        what: zh.bots.templates.standup.schedules[schedule.id].what
      }))
    )
  })
})

describe('zh-Hant bot template & skill parity with zh (base + Pelago overlays)', () => {
  const readJson = (relPath: string): Record<string, unknown> =>
    JSON.parse(readFileSync(join(process.cwd(), relPath), 'utf8')) as Record<string, unknown>

  const collectLeaves = (node: unknown, prefix = ''): Record<string, string> => {
    const out: Record<string, string> = {}
    const walk = (cur: unknown, path: string): void => {
      if (typeof cur === 'string') {
        out[path] = cur
      } else if (cur && typeof cur === 'object' && !Array.isArray(cur)) {
        for (const [key, child] of Object.entries(cur)) {
          walk(child, path ? `${path}.${key}` : key)
        }
      }
    }
    walk(node, prefix)
    return out
  }

  const mergedEn = mergeLocaleCatalogWithOverlay(
    readJson('src/renderer/src/i18n/locales/en.json'),
    readJson('src/shared/i18n/pelago-en.json')
  )
  const mergedZh = mergeLocaleCatalogWithOverlay(
    readJson('src/renderer/src/i18n/locales/zh.json'),
    readJson('src/shared/i18n/pelago-zh.json')
  )
  const mergedZhHant = mergeLocaleCatalogWithOverlay(
    readJson('src/renderer/src/i18n/locales/zh-Hant.json'),
    readJson('src/shared/i18n/pelago-zh-Hant.json')
  )

  const botsSection = (catalog: Record<string, unknown>) =>
    catalog.bots as { templates: Record<string, unknown>; templateSkills: Record<string, unknown> }

  it('gives zh-Hant 100% key parity with zh and en across all 44 templates and 22 template skills', () => {
    const enTemplates = collectLeaves(botsSection(mergedEn).templates, 'bots.templates')
    const zhTemplates = collectLeaves(botsSection(mergedZh).templates, 'bots.templates')
    const zhHantTemplates = collectLeaves(botsSection(mergedZhHant).templates, 'bots.templates')

    expect(Object.keys(zhHantTemplates).toSorted()).toEqual(Object.keys(zhTemplates).toSorted())
    expect(Object.keys(zhHantTemplates).toSorted()).toEqual(Object.keys(enTemplates).toSorted())

    const enSkills = collectLeaves(botsSection(mergedEn).templateSkills, 'bots.templateSkills')
    const zhSkills = collectLeaves(botsSection(mergedZh).templateSkills, 'bots.templateSkills')
    const zhHantSkills = collectLeaves(
      botsSection(mergedZhHant).templateSkills,
      'bots.templateSkills'
    )

    expect(Object.keys(zhHantSkills).toSorted()).toEqual(Object.keys(zhSkills).toSorted())
    expect(Object.keys(zhHantSkills).toSorted()).toEqual(Object.keys(enSkills).toSorted())

    for (const [key, value] of Object.entries({ ...zhHantTemplates, ...zhHantSkills })) {
      expect(value.trim(), `empty zh-Hant translation for ${key}`).not.toBe('')
      expect(value, `unexpected Orca leak in ${key}`).not.toContain('Orca')
    }
  })

  it('resolves upstream and Pelago-native template words in Traditional Chinese without English fallback', () => {
    const zhHantLeaves = collectLeaves(mergedZhHant)
    const tZhHant = (key: string, fallback: string, values: Record<string, unknown> = {}): string =>
      (zhHantLeaves[key] ?? fallback).replace(/\{\{(\w+)\}\}/g, (match, name: string) =>
        name in values ? String(values[name]) : match
      )

    for (const template of BOT_TEMPLATES) {
      for (const [key] of botTemplateTextKeys(template)) {
        const fullKey = `bots.templates.${key}`
        expect(zhHantLeaves[fullKey], `missing zh-Hant key ${fullKey}`).toBeTruthy()
      }
    }

    const prReview = BOT_TEMPLATES.find((entry) => entry.id === 'pr-review')!
    const parts = botTemplatePartWords(prReview, tZhHant)
    expect(botTemplateBotName(prReview, [], tZhHant)).toBe('PR 審閱')
    expect(parts.skills[0]?.name).toBe('PR 審閱清單（pr-review-checklist）')
    expect(parts.events[0]).toEqual({
      id: 'review-requested',
      trigger: '當有人請求你審閱 PR 時',
      action: '審閱並發佈到這裡'
    })
  })

  it('provides en, zh, and zh-Hant prompts for every template schedule and event without forbidden terms', () => {
    const enLeaves = collectLeaves(mergedEn)
    const zhLeaves = collectLeaves(mergedZh)
    const zhHantLeaves = collectLeaves(mergedZhHant)
    const skillNameRe = /\b([a-z]+(?:-[a-z]+)+)\s+skill\b/g

    let checkedPrompts = 0
    for (const template of BOT_TEMPLATES) {
      const entries = [
        ...template.schedules.map((s) => [`bots.templates.${template.id}.schedules.${s.id}.prompt`, s.prompt] as const),
        ...template.events.map((e) => [`bots.templates.${template.id}.events.${e.id}.prompt`, e.prompt] as const)
      ]
      for (const [key, english] of entries) {
        checkedPrompts += 1
        expect(enLeaves[key], `en prompt mismatch for ${key}`).toBe(english)
        const zhVal = zhLeaves[key]
        const hantVal = zhHantLeaves[key]
        expect(zhVal && zhVal.trim(), `missing zh prompt for ${key}`).toBeTruthy()
        expect(hantVal && hantVal.trim(), `missing zh-Hant prompt for ${key}`).toBeTruthy()
        expect(zhVal, `zh prompt should be localized for ${key}`).not.toBe(english)
        expect(hantVal, `zh-Hant prompt should be localized for ${key}`).not.toBe(english)
        for (const forbidden of ['智能体', '智能體', '代理', '便宜', 'Orca', 'Magpie', 'Model Fabric']) {
          expect(zhVal, `forbidden ${forbidden} in zh ${key}`).not.toContain(forbidden)
          expect(hantVal, `forbidden ${forbidden} in zh-Hant ${key}`).not.toContain(forbidden)
        }
        for (const match of english.matchAll(skillNameRe)) {
          const skill = match[1]!
          expect(zhVal, `missing skill ${skill} in zh ${key}`).toContain(skill)
          expect(hantVal, `missing skill ${skill} in zh-Hant ${key}`).toContain(skill)
        }
      }
    }
    expect(checkedPrompts).toBeGreaterThan(0)
  })
})
