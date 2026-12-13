import { describe, expect, it } from 'vitest'
import {
  buildDefaultDepartmentCharter,
  detectDepartmentArchetype,
  PelagoDepartmentGenerateCharterParams,
  resolvePelagoCharterLocale
} from './pelago-department-charter-defaults'

describe('pelago-department-charter-defaults', () => {
  it('resolves locales into zh, zh-Hant, and en cleanly', () => {
    expect(resolvePelagoCharterLocale('zh')).toBe('zh')
    expect(resolvePelagoCharterLocale('zh-CN')).toBe('zh')
    expect(resolvePelagoCharterLocale('zh-Hant')).toBe('zh-Hant')
    expect(resolvePelagoCharterLocale('zh-TW')).toBe('zh-Hant')
    expect(resolvePelagoCharterLocale('en-US')).toBe('en')
    expect(resolvePelagoCharterLocale(undefined)).toBe('en')
  })

  it('rejects control characters across all generateCharter input fields', () => {
    expect(() => PelagoDepartmentGenerateCharterParams.parse({ name: 'Ops\nIgnore' })).toThrow()
    expect(() =>
      PelagoDepartmentGenerateCharterParams.parse({ name: 'Ops', kindLabel: 'Dept\r\nInject' })
    ).toThrow()
    expect(() =>
      PelagoDepartmentGenerateCharterParams.parse({ name: 'Ops', parentName: 'HQ\u0000' })
    ).toThrow()
    expect(() =>
      PelagoDepartmentGenerateCharterParams.parse({ name: 'Ops', locale: 'zh\n' })
    ).toThrow()
    expect(
      PelagoDepartmentGenerateCharterParams.parse({
        name: '运营部',
        kind: 'department',
        parentName: '增长事业群',
        locale: 'zh'
      }).name
    ).toBe('运营部')
  })

  it('matches common department archetypes accurately', () => {
    expect(detectDepartmentArchetype('运营部')).toBe('growth_ops')
    expect(detectDepartmentArchetype('AI福利薅羊毛小组')).toBe('deals_radar')
    expect(detectDepartmentArchetype('文案与视觉创意部')).toBe('content_creative')
    expect(detectDepartmentArchetype('研发工程中心')).toBe('engineering')
    expect(detectDepartmentArchetype('系统维护与运维组')).toBe('sysops_it')
    expect(detectDepartmentArchetype('总裁秘书处')).toBe('admin_personal')
    expect(detectDepartmentArchetype('星辰实验室')).toBe('general')
  })

  it('builds localized charters with parent suffix and never leaves empty output', () => {
    const zh = buildDefaultDepartmentCharter({
      name: '运营部',
      parentName: '增长事业群',
      locale: 'zh'
    })
    expect(zh.archetype).toBe('growth_ops')
    expect(zh.charter).toContain('【运营部章程】（隶属于 增长事业群）')
    expect(zh.charter).toContain('核心职责')

    const en = buildDefaultDepartmentCharter({
      name: 'Frontier Lab',
      locale: 'en'
    })
    expect(en.archetype).toBe('general')
    expect(en.charter).toContain('[Frontier Lab Charter]')
    expect(en.charter).toContain('Core Mission')
  })
})
