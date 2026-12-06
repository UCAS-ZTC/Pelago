// Configurable company-style organization terminology presets & label deduplication.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const PELAGO_ORG_TERMINOLOGY_PRESETS = [
  'pragmatic',
  'corporate',
  'alibaba',
  'advisory',
  'custom'
] as const
export type PelagoOrgTerminologyPreset = (typeof PELAGO_ORG_TERMINOLOGY_PRESETS)[number]

export type PelagoOrgTerminologyFields = {
  companyName: string
  ownerLabel: string
  chiefLabel: string
  chiefShortLabel: string
  leadLabel: string
  memberLabel: string
  departmentLabel: string
  squadLabel: string
}

export type ResolvedPelagoOrgTerminology = PelagoOrgTerminologyFields & {
  preset: PelagoOrgTerminologyPreset
}

type BuiltinPreset = Exclude<PelagoOrgTerminologyPreset, 'custom'>
export const DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET: BuiltinPreset = 'pragmatic'
type LocaleBucket = 'zh-Hans' | 'zh-Hant' | 'en'

const PRESET_TABLES: Record<LocaleBucket, Record<BuiltinPreset, PelagoOrgTerminologyFields>> = {
  'zh-Hans': {
    pragmatic: {
      companyName: '',
      ownerLabel: '创始人',
      chiefLabel: '总裁助理',
      chiefShortLabel: '总助',
      leadLabel: 'Leader',
      memberLabel: '成员',
      departmentLabel: '部门',
      squadLabel: '小组'
    },
    corporate: {
      companyName: '',
      ownerLabel: '董事长 / CEO',
      chiefLabel: 'COO',
      chiefShortLabel: 'COO',
      leadLabel: '部门总监',
      memberLabel: '专员',
      departmentLabel: '部门',
      squadLabel: '项目组'
    },
    alibaba: {
      companyName: '',
      ownerLabel: '老板',
      chiefLabel: '总政委',
      chiefShortLabel: '政委',
      leadLabel: '主管',
      memberLabel: '同学',
      departmentLabel: '事业群',
      squadLabel: '虚线组'
    },
    advisory: {
      companyName: '',
      ownerLabel: '人类主人',
      chiefLabel: '幕僚长',
      chiefShortLabel: '幕僚长',
      leadLabel: '部门主管',
      memberLabel: '执行专员',
      departmentLabel: '部门',
      squadLabel: '小组'
    }
  },
  'zh-Hant': {
    pragmatic: {
      companyName: '',
      ownerLabel: '創辦人',
      chiefLabel: '總裁助理',
      chiefShortLabel: '總助',
      leadLabel: 'Leader',
      memberLabel: '成員',
      departmentLabel: '部門',
      squadLabel: '小組'
    },
    corporate: {
      companyName: '',
      ownerLabel: '董事長 / CEO',
      chiefLabel: 'COO',
      chiefShortLabel: 'COO',
      leadLabel: '部門總監',
      memberLabel: '專員',
      departmentLabel: '部門',
      squadLabel: '專案組'
    },
    alibaba: {
      companyName: '',
      ownerLabel: '老闆',
      chiefLabel: '總政委',
      chiefShortLabel: '政委',
      leadLabel: '主管',
      memberLabel: '同學',
      departmentLabel: '事業群',
      squadLabel: '虛線組'
    },
    advisory: {
      companyName: '',
      ownerLabel: '人類主人',
      chiefLabel: '幕僚長',
      chiefShortLabel: '幕僚長',
      leadLabel: '部門主管',
      memberLabel: '執行專員',
      departmentLabel: '部門',
      squadLabel: '小組'
    }
  },
  en: {
    pragmatic: {
      companyName: '',
      ownerLabel: 'Founder',
      chiefLabel: 'Executive Coordinator',
      chiefShortLabel: 'Exec',
      leadLabel: 'Team Lead',
      memberLabel: 'Member',
      departmentLabel: 'Department',
      squadLabel: 'Squad'
    },
    corporate: {
      companyName: '',
      ownerLabel: 'CEO',
      chiefLabel: 'COO',
      chiefShortLabel: 'COO',
      leadLabel: 'Director',
      memberLabel: 'Specialist',
      departmentLabel: 'Department',
      squadLabel: 'Project Group'
    },
    alibaba: {
      companyName: '',
      ownerLabel: 'Boss',
      chiefLabel: 'Chief Partner',
      chiefShortLabel: 'Partner',
      leadLabel: 'BG Lead',
      memberLabel: 'Teammate',
      departmentLabel: 'Division',
      squadLabel: 'Task Force'
    },
    advisory: {
      companyName: '',
      ownerLabel: 'Human Owner',
      chiefLabel: 'Chief of Staff',
      chiefShortLabel: 'Chief',
      leadLabel: 'Team Lead',
      memberLabel: 'Specialist',
      departmentLabel: 'Department',
      squadLabel: 'Group'
    }
  }
}

export const PELAGO_OWNER_LABEL_MAX_LENGTH = 40

const optLabel = (max: number) => z.string().trim().max(max).optional().catch(undefined)
const strictOptLabel = (max: number) => z.string().trim().max(max).nullable().optional()

export const PelagoOrgTerminologySchema = lazyZodSchema(() =>
  z.object({
    preset: z.enum(PELAGO_ORG_TERMINOLOGY_PRESETS).optional().catch(undefined),
    companyName: optLabel(48),
    ownerLabel: optLabel(PELAGO_OWNER_LABEL_MAX_LENGTH),
    chiefLabel: optLabel(24),
    chiefShortLabel: optLabel(12),
    leadLabel: optLabel(24),
    memberLabel: optLabel(24),
    departmentLabel: optLabel(24),
    squadLabel: optLabel(24)
  })
)

export const PelagoOrgTerminologyInputSchema = lazyZodSchema(() =>
  z.strictObject({
    preset: z.enum(PELAGO_ORG_TERMINOLOGY_PRESETS).optional(),
    companyName: strictOptLabel(48),
    ownerLabel: strictOptLabel(PELAGO_OWNER_LABEL_MAX_LENGTH),
    chiefLabel: strictOptLabel(24),
    chiefShortLabel: strictOptLabel(12),
    leadLabel: strictOptLabel(24),
    memberLabel: strictOptLabel(24),
    departmentLabel: strictOptLabel(24),
    squadLabel: strictOptLabel(24)
  })
)

export type PelagoOrgTerminology = z.infer<typeof PelagoOrgTerminologySchema>
export type PelagoOrgTerminologyInput = z.infer<typeof PelagoOrgTerminologyInputSchema>

function localeBucketFor(locale?: string | null): LocaleBucket {
  const lower = (locale ?? '').trim().toLowerCase()
  if (lower.startsWith('zh')) {
    return lower.includes('hant') || lower.includes('tw') || lower.includes('hk')
      ? 'zh-Hant'
      : 'zh-Hans'
  }
  if (!lower) {
    return 'zh-Hans'
  }
  return 'en'
}

export function getPresetOrgTerminology(
  preset: BuiltinPreset,
  locale?: string | null
): PelagoOrgTerminologyFields {
  return { ...PRESET_TABLES[localeBucketFor(locale)][preset] }
}

function cleanOverride(value: string | null | undefined): string | undefined {
  const trimmed = value?.replace(/\p{Cc}+/gu, '').trim()
  return trimmed ? trimmed : undefined
}

export function normalizeOrgTerminology(
  raw: PelagoOrgTerminology | PelagoOrgTerminologyInput | null | undefined
): PelagoOrgTerminology {
  const preset = raw?.preset ?? DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET
  const out: PelagoOrgTerminology = { preset }
  const keys: readonly (keyof PelagoOrgTerminologyFields)[] = [
    'companyName',
    'ownerLabel',
    'chiefLabel',
    'chiefShortLabel',
    'leadLabel',
    'memberLabel',
    'departmentLabel',
    'squadLabel'
  ]
  for (const key of keys) {
    const cleaned = cleanOverride(raw?.[key])
    if (cleaned) {
      out[key] = cleaned
    }
  }
  return out
}

export function resolvePelagoOrgTerminology(
  raw: PelagoOrgTerminology | null | undefined,
  locale?: string | null
): ResolvedPelagoOrgTerminology {
  const preset = raw?.preset ?? DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET
  const baseKey: BuiltinPreset =
    preset === 'custom' ? DEFAULT_PELAGO_ORG_TERMINOLOGY_PRESET : preset
  const base = PRESET_TABLES[localeBucketFor(locale)][baseKey]
  const chiefLabel = cleanOverride(raw?.chiefLabel) ?? base.chiefLabel
  const explicitShort = cleanOverride(raw?.chiefShortLabel)
  // Derive a compact short label automatically when chiefLabel is customized without an explicit short label.
  const chiefShortLabel =
    explicitShort ??
    (cleanOverride(raw?.chiefLabel) ? chiefLabel.slice(0, 6) : base.chiefShortLabel)
  return {
    preset,
    companyName: cleanOverride(raw?.companyName) ?? base.companyName,
    ownerLabel: cleanOverride(raw?.ownerLabel) ?? base.ownerLabel,
    chiefLabel,
    chiefShortLabel,
    leadLabel: cleanOverride(raw?.leadLabel) ?? base.leadLabel,
    memberLabel: cleanOverride(raw?.memberLabel) ?? base.memberLabel,
    departmentLabel: cleanOverride(raw?.departmentLabel) ?? base.departmentLabel,
    squadLabel: cleanOverride(raw?.squadLabel) ?? base.squadLabel
  }
}

function normToken(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

/** Deduplicates display labels (e.g. avoids `幕僚长 [幕僚长] 幕僚长` when name === role === title). */
export function deduplicateOrgLabels(
  candidates: readonly (string | null | undefined)[],
  exclude: readonly (string | null | undefined)[] = []
): string[] {
  const seen = new Set<string>()
  for (const item of exclude) {
    if (item) {
      const key = normToken(item)
      if (key) {
        seen.add(key)
      }
    }
  }
  const result: string[] = []
  for (const item of candidates) {
    const trimmed = item?.trim()
    if (!trimmed) {
      continue
    }
    const key = normToken(trimmed)
    if (!seen.has(key)) {
      seen.add(key)
      result.push(trimmed)
    }
  }
  return result
}
