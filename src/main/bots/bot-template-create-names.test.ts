import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import { proposalCreateParams, type BotProposal } from '../../shared/bots/bot-proposal'
import { botTemplateNamesShown } from '../../shared/bots/bot-template-text'
import { botTemplate } from '../../shared/bots/bot-templates'
import { mergeLocaleCatalogWithOverlay } from '../../shared/i18n/pelago-locale-overlay-apply'
import {
  BOT_TEMPLATE_PROMPT_MAX,
  BotCreate
} from '../../shared/rpc-contract/bots-lifecycle-params'
import type { BotHomeFilesystem } from './bot-home'
import { botTemplateCreation, templatePackage } from './bot-template-create'

const template = botTemplate('executive-secretary')!
const securityTemplate = botTemplate('security-check')!
/** The reader's language, as a prefix. */
const t = (_key: string, english: string): string => `zh:${english}`

function catalogTranslator(locale: 'zh' | 'zh-Hant') {
  const read = (rel: string) =>
    JSON.parse(readFileSync(join(process.cwd(), rel), 'utf8')) as Record<string, unknown>
  const merged = mergeLocaleCatalogWithOverlay(
    read(`src/renderer/src/i18n/locales/${locale}.json`),
    read(`src/shared/i18n/pelago-${locale}.json`)
  )
  const leaves = new Map<string, string>()
  const walk = (node: unknown, prefix: string): void => {
    if (typeof node === 'string') {
      leaves.set(prefix, node)
    } else if (node && typeof node === 'object' && !Array.isArray(node)) {
      for (const [k, v] of Object.entries(node)) {
        walk(v, prefix ? `${prefix}.${k}` : k)
      }
    }
  }
  walk(merged, '')
  return (key: string, fallback: string): string => leaves.get(key) ?? fallback
}

describe('an employee hired from a template', () => {
  it('has its schedules named as the owner read them', () => {
    const params = proposalCreateParams(
      { name: 'Ada', purpose: '', templateId: template.id } as unknown as BotProposal,
      'pelago-direct',
      { templatePackages: true, ...botTemplateNamesShown(template, t) }
    )
    const made = templatePackage(template, [], {
      language: 'zh',
      shownName: params.templateNameShown,
      scheduleNames: params.fromTemplate!.scheduleNames,
      schedulePrompts: params.fromTemplate!.schedulePrompts
    })
    const name = 'zh:Executive secretary\uFF1Azh:Daily top-3 priorities'
    expect(made.schedules.map((schedule) => schedule.name)).toEqual([name])
    expect(made.setup!.schedulesOff).toEqual([name])
    expect(made.schedules[0]!.prompt).toBe(`zh:${template.schedules[0]!.prompt}`)
    expect(made.schedules[0]!.prompt).not.toContain('Respond and write all deliverables')
  })

  it('uses a fullwidth colon in Simplified and Traditional Chinese schedule names and keeps ASCII colon-space in English', () => {
    const scheduleId = template.schedules[0]!.id
    const zh = templatePackage(template, [], {
      language: 'zh',
      shownName: '每日晨晚报助理',
      scheduleNames: { [scheduleId]: '每天早上列 3 件最重要的事' }
    })
    expect(zh.schedules[0]!.name).toBe('每日晨晚报助理\uFF1A每天早上列 3 件最重要的事')
    expect(zh.setup.schedulesOff).toEqual(['每日晨晚报助理\uFF1A每天早上列 3 件最重要的事'])

    const zhHant = templatePackage(template, [], {
      language: 'zh-Hant',
      shownName: '每日晨晚報助理',
      scheduleNames: { [scheduleId]: '每天早上列 3 件最重要的事' }
    })
    expect(zhHant.schedules[0]!.name).toBe('每日晨晚報助理\uFF1A每天早上列 3 件最重要的事')

    const en = templatePackage(template, [], {
      language: 'en',
      shownName: 'Executive secretary',
      scheduleNames: { [scheduleId]: 'Daily top-3 priorities' }
    })
    expect(en.schedules[0]!.name).toBe('Executive secretary: Daily top-3 priorities')
  })

  it.each(['zh', 'zh-Hant'] as const)(
    'saves localized schedule and event prompts without the English tail sentence in %s',
    (locale) => {
      const tLocale = catalogTranslator(locale)
      const params = proposalCreateParams(
        { name: 'Guard', purpose: '', templateId: securityTemplate.id } as unknown as BotProposal,
        'pelago-direct',
        { templatePackages: true, ...botTemplateNamesShown(securityTemplate, tLocale), botLanguage: locale }
      )
      const made = templatePackage(securityTemplate, securityTemplate.skills, {
        language: locale,
        shownName: params.templateNameShown,
        scheduleNames: params.fromTemplate!.scheduleNames,
        schedulePrompts: params.fromTemplate!.schedulePrompts,
        eventPrompts: params.fromTemplate!.eventPrompts
      })

      const expectedSchedulePrompt = tLocale(
        'bots.templates.security-check.schedules.weekly-review.prompt',
        securityTemplate.schedules[0]!.prompt
      )
      const expectedEventPrompt = tLocale(
        'bots.templates.security-check.events.pr-merged.prompt',
        securityTemplate.events[0]!.prompt
      )
      expect(made.schedules[0]!.prompt).toBe(expectedSchedulePrompt)
      expect(made.schedules[0]!.prompt).toContain('security-checklist')
      expect(made.schedules[0]!.prompt).not.toContain('Respond and write all deliverables')

      expect(made.setup.eventsSuggested[0]!.prompt).toBe(expectedEventPrompt)
      expect(made.setup.eventsSuggested[0]!.prompt).toContain('security-checklist')
      expect(made.setup.eventsSuggested[0]!.prompt).not.toContain(
        'Respond and write all deliverables'
      )
    }
  )

  it('keeps the English names and language suffix when an older client sends no prompts', () => {
    expect(templatePackage(template, []).schedules[0]!.name).toBe(
      'Executive secretary: Daily top-3 priorities'
    )
    const legacyZh = templatePackage(securityTemplate, [], { language: 'zh' })
    expect(legacyZh.schedules[0]!.prompt).toBe(
      `${securityTemplate.schedules[0]!.prompt} (Respond and write all deliverables in Simplified Chinese unless asked otherwise.)`
    )
    expect(legacyZh.setup.eventsSuggested[0]!.prompt).toBe(
      `${securityTemplate.events[0]!.prompt} (Respond and write all deliverables in Simplified Chinese unless asked otherwise.)`
    )
  })

  it('keeps the language suffix if a non-English client fell back to the raw English prompt', () => {
    const fallbackZh = templatePackage(securityTemplate, [], {
      language: 'zh',
      schedulePrompts: { 'weekly-review': securityTemplate.schedules[0]!.prompt },
      eventPrompts: { 'pr-merged': securityTemplate.events[0]!.prompt }
    })
    expect(fallbackZh.schedules[0]!.prompt).toContain('Simplified Chinese')
    expect(fallbackZh.setup.eventsSuggested[0]!.prompt).toContain('Simplified Chinese')
  })

  it('wires schedulePrompts and eventPrompts through botTemplateCreation into schedules and setup.json', async () => {
    const tZh = catalogTranslator('zh')
    const params = proposalCreateParams(
      { name: 'Guard', purpose: '', templateId: securityTemplate.id } as unknown as BotProposal,
      'pelago-direct',
      { templatePackages: true, ...botTemplateNamesShown(securityTemplate, tZh), botLanguage: 'zh' }
    )
    const written = new Map<string, string>()
    const createdSchedules: { name: string; prompt: string }[] = []
    const made = botTemplateCreation(
      {
        bots: { delete: vi.fn(async () => ({ deleted: true })) },
        filesystem: {
          makeDirectory: vi.fn(async () => undefined),
          writeText: vi.fn(async (filePath: string, text: string) => {
            written.set(filePath.replace(/\\/g, '/'), text)
            return true
          }),
          readText: vi.fn(async () => null)
        } as unknown as BotHomeFilesystem,
        botsRoot: () => '/bots',
        createPausedSchedule: vi.fn(async (_bot, schedule) => {
          createdSchedules.push({ name: schedule.name, prompt: schedule.prompt })
        })
      },
      { ...params, fromTemplate: params.fromTemplate! }
    )
    await made.finish({ id: 'bot-1', name: 'Guard', folder: 'guard', agent: 'pelago-direct' } as Bot)

    expect(createdSchedules[0]!.prompt).toBe(
      tZh('bots.templates.security-check.schedules.weekly-review.prompt', '')
    )
    expect(createdSchedules[0]!.prompt).not.toContain('Respond and write all deliverables')

    const setupEntry = [...written.entries()].find(([filePath]) =>
      filePath.endsWith('/import/shared-setup.json')
    )
    expect(setupEntry).toBeDefined()
    const setupJson = JSON.parse(setupEntry![1]) as {
      eventsSuggested: { prompt?: string }[]
    }
    expect(setupJson.eventsSuggested[0]!.prompt).toBe(
      tZh('bots.templates.security-check.events.pr-merged.prompt', '')
    )
    expect(setupJson.eventsSuggested[0]!.prompt).not.toContain('Respond and write all deliverables')
  })

  it('validates schedulePrompts and eventPrompts length bounds in BotCreate schema', () => {
    const valid = BotCreate.safeParse({
      name: 'Ada',
      fromTemplate: {
        id: 'security-check',
        skills: ['security-checklist'],
        schedulePrompts: { 'weekly-review': '检查上周合并的 PR。' },
        eventPrompts: { 'pr-merged': '有 PR 合并时检查一次。' }
      }
    })
    expect(valid.success).toBe(true)

    const tooLong = BotCreate.safeParse({
      name: 'Ada',
      fromTemplate: {
        id: 'security-check',
        skills: [],
        schedulePrompts: { 'weekly-review': 'x'.repeat(BOT_TEMPLATE_PROMPT_MAX + 1) }
      }
    })
    expect(tooLong.success).toBe(false)

    const blankPrompt = BotCreate.safeParse({
      name: 'Ada',
      fromTemplate: {
        id: 'security-check',
        skills: [],
        eventPrompts: { 'pr-merged': '   ' }
      }
    })
    expect(blankPrompt.success).toBe(false)
  })
})
