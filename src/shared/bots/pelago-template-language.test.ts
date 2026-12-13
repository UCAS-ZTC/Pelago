import { describe, expect, it } from 'vitest'
import { botFirstKickoff } from './bot-import'
import { proposalSoul } from './bot-proposal'
import { BOT_TEMPLATE_CATEGORIES, BOT_TEMPLATES, botTemplate } from './bot-templates'

describe('Pelago expanded templates & active-language seeding', () => {
  it('exposes unique template ids across all 10 categories with everyday categories prioritized first', () => {
    expect(BOT_TEMPLATE_CATEGORIES.slice(0, 6)).toEqual([
      'personal',
      'growth',
      'deals',
      'creative',
      'research',
      'ops'
    ])
    const ids = BOT_TEMPLATES.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(BOT_TEMPLATES.length).toBeGreaterThanOrEqual(40)
    for (const keyId of [
      'executive-secretary',
      'xhs-operator',
      'x-twitter-operator',
      'ai-perks-hunter',
      'all-round-copywriter',
      'visual-prompt-director',
      'local-system-maintainer'
    ]) {
      const tpl = botTemplate(keyId)
      expect(tpl).not.toBeNull()
      expect(tpl?.connectors).toEqual([])
    }
  })

  it('writes SOUL.md and first-turn kickoff in Simplified / Traditional Chinese when botLanguage matches Pelago UI', () => {
    const zhSoul = proposalSoul(
      '全能私人秘书',
      {
        purpose: '统筹每日重点待办与会议纪要',
        watches: '你的日常备忘与会议记录',
        does: '整理 Top 3 计划与会议纪要',
        reports: '每天上午 9 点',
        templateId: 'executive-secretary'
      },
      'zh'
    )
    expect(zhSoul).toContain('## 工作方式')
    expect(zhSoul).toContain('## 原则与边界')
    expect(zhSoul).toContain('默认工作语言：简体中文')
    expect(zhSoul).not.toContain('## How I work')

    const zhHantSoul = proposalSoul(
      '全能私人秘書',
      {
        purpose: '統籌每日重點待辦'
      },
      'zh-Hant'
    )
    expect(zhHantSoul).toContain('## 原則與邊界')
    expect(zhHantSoul).toContain('預設工作語言：繁體中文')

    const kickoffZh = botFirstKickoff(
      { name: '小红书运营专员', templateId: 'xhs-operator' },
      { locale: 'zh', shownName: '小红书运营专员' }
    )
    expect(kickoffZh).toContain('简体中文')
    expect(kickoffZh).toContain('小红书运营专员')

    // Regression M6: kickoff retry without options preserves persisted botLanguage & templateNameShown
    const kickoffRetryZh = botFirstKickoff({
      name: '全能私人秘书',
      templateId: 'executive-secretary',
      botLanguage: 'zh',
      templateNameShown: '全能私人秘书'
    })
    expect(kickoffRetryZh).toContain('简体中文')
    expect(kickoffRetryZh).toContain('全能私人秘书')

    const kickoffRetryPlainZhHant = botFirstKickoff({
      name: '個人助理',
      botLanguage: 'zh-Hant'
    })
    expect(kickoffRetryPlainZhHant).toContain('繁體中文')
  })
})
