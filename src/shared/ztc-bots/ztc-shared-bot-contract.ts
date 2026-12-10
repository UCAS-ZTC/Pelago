// ZTC shared bot configuration contract: opt-out inheritance helpers, constants, and RPC param schemas.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { OptionalString } from '../rpc-contract/rpc-param-primitives'
import { pelagoBotCallerFields } from './pelago-governance-contract'
import { ZtcEvidenceRefSchema } from './pelago-verified-artifact-rpc-params'

/** Underscore-prefixed directory under ~/.orca/bots/, guaranteed never to collide with BotSchema.folder. */
export const ZTC_SHARED_FOLDER_NAME = '_shared'
export const ZTC_SHARED_SOUL_FILE = 'SOUL.md'
export const ZTC_SHARED_MEMORY_FILE = 'MEMORY.md'
export const ZTC_SHARED_DEFAULTS_FILE = 'defaults.json'
export const ZTC_SHARED_MEMORY_BOT_ID = '__ztc_shared__'
export const ZTC_SHARED_MEMORY_LINE_CAP = 120
export const ZTC_SHARED_TOPIC_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}\.md$/i

export const ZTC_SHARED_SOUL_SEED = [
  '# Shared Bot Instructions',
  '',
  'Global rules, style conventions, and team context shared by every bot (existing and newly created).',
  ''
].join('\n')

export const ZTC_SHARED_MEMORY_SEED = [
  '# Shared Memory',
  '',
  'One line per shared fact across all bots, newest first. Detailed shared docs live in memory/<topic>.md.',
  ''
].join('\n')

export type ZtcSharedSeedLocale = 'en' | 'zh' | 'zh-Hant'

export function normalizeSharedSeedLocale(locale?: string | null): ZtcSharedSeedLocale {
  const raw = locale?.trim().toLowerCase() ?? ''
  if (!raw.startsWith('zh')) {
    return 'en'
  }
  if (
    raw.includes('hant') ||
    raw.includes('-tw') ||
    raw.includes('_tw') ||
    raw.includes('-hk') ||
    raw.includes('_hk') ||
    raw.includes('-mo') ||
    raw.includes('_mo')
  ) {
    return 'zh-Hant'
  }
  return 'zh'
}

export function buildLocalizedSharedSoulSeed(locale?: string | null): string {
  const resolved = normalizeSharedSeedLocale(locale)
  if (resolved === 'zh') {
    return [
      '# 团队共享指令（SOUL）',
      '',
      '所有 AI 员工（现有及新入职）共同遵守的全局准则、输出风格与公司背景。',
      ''
    ].join('\n')
  }
  if (resolved === 'zh-Hant') {
    return [
      '# 團隊共享指令（SOUL）',
      '',
      '所有 AI 員工（現有及新到職）共同遵守的全域準則、輸出風格與公司背景。',
      ''
    ].join('\n')
  }
  return ZTC_SHARED_SOUL_SEED
}

export function buildLocalizedSharedMemorySeed(locale?: string | null): string {
  const resolved = normalizeSharedSeedLocale(locale)
  if (resolved === 'zh') {
    return [
      '# 团队共享记忆（MEMORY）',
      '',
      '每行记录一条跨员工共享事实，最新在前。较长的专题文档请放在 memory/<topic>.md。',
      ''
    ].join('\n')
  }
  if (resolved === 'zh-Hant') {
    return [
      '# 團隊共享記憶（MEMORY）',
      '',
      '每行記錄一條跨員工共享事實，最新在前。較長的專題文件請放在 memory/<topic>.md。',
      ''
    ].join('\n')
  }
  return ZTC_SHARED_MEMORY_SEED
}

export const ZTC_SHARED_MEMORY_SEED_INTROS: readonly string[] = [
  'One line per shared fact across all bots, newest first. Detailed shared docs live in memory/<topic>.md.',
  '每行记录一条跨员工共享事实，最新在前。较长的专题文档请放在 memory/<topic>.md。',
  '每行記錄一條跨員工共享事實，最新在前。較長的專題文件請放在 memory/<topic>.md。'
]

export function isDefaultZtcSharedSoul(text: string | null | undefined): boolean {
  const trimmed = text?.trim()
  if (!trimmed) {
    return true
  }
  return (
    trimmed === ZTC_SHARED_SOUL_SEED.trim() ||
    trimmed === buildLocalizedSharedSoulSeed('zh').trim() ||
    trimmed === buildLocalizedSharedSoulSeed('zh-Hant').trim()
  )
}

export function isDefaultZtcSharedMemory(text: string | null | undefined): boolean {
  const trimmed = text?.trim()
  if (!trimmed) {
    return true
  }
  return (
    trimmed === ZTC_SHARED_MEMORY_SEED.trim() ||
    trimmed === buildLocalizedSharedMemorySeed('zh').trim() ||
    trimmed === buildLocalizedSharedMemorySeed('zh-Hant').trim()
  )
}

export function ztcBotSharedSoulEnabled(bot?: { inheritSharedSoul?: boolean } | null): boolean {
  return bot?.inheritSharedSoul !== false
}

export function ztcBotSharedMemoryEnabled(bot?: { inheritSharedMemory?: boolean } | null): boolean {
  return bot?.inheritSharedMemory !== false
}

export function ztcBotSharedSkillsEnabled(bot?: { inheritSharedSkills?: boolean } | null): boolean {
  return bot?.inheritSharedSkills !== false
}

export function isValidZtcSharedTopicName(name: string): boolean {
  return ZTC_SHARED_TOPIC_NAME_PATTERN.test(name) && !name.includes('..')
}

export type ZtcSharedBotSnapshot = {
  folder: string
  soul: string
  soulSignature: string
  memory: string
  topics: string[]
}

const TopicNameSchema = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .regex(ZTC_SHARED_TOPIC_NAME_PATTERN, 'Topic file name must be like topic-name.md')
)

export const ZtcSharedEmptyParams = lazyZodSchema(() => z.object({}))

export const ZtcSharedGetParams = lazyZodSchema(() =>
  z.object({
    locale: z.string().max(128).optional()
  })
)

export const ZtcSharedSaveSoulParams = lazyZodSchema(() =>
  z.strictObject({
    text: z.string().max(100_000),
    expectedSignature: z.string().max(128).optional(),
    ...pelagoBotCallerFields()
  })
)

export const ZtcSharedMemoryAddParams = lazyZodSchema(() =>
  z.strictObject({
    text: z.string().trim().min(1, 'Missing memory text').max(2_000),
    botId: OptionalString,
    evidence: ZtcEvidenceRefSchema.optional(),
    ...pelagoBotCallerFields()
  })
)

export const ZtcSharedMemoryEditParams = lazyZodSchema(() =>
  z.strictObject({
    fact: z.string().max(2_000).optional(),
    text: z.string().max(2_000),
    ...pelagoBotCallerFields()
  })
)

export const ZtcSharedMemoryForgetParams = lazyZodSchema(() =>
  z.strictObject({
    fact: z.string().trim().min(1, 'Missing fact to forget').max(2_000),
    botId: OptionalString,
    ...pelagoBotCallerFields()
  })
)

export const ZtcSharedMemoryUndoParams = lazyZodSchema(() =>
  z.strictObject({
    id: z.string().min(1).max(128),
    ...pelagoBotCallerFields()
  })
)

export const ZtcSharedMemorySearchParams = lazyZodSchema(() =>
  z.strictObject({
    query: z.string().trim().min(1, 'Missing search query').max(500)
  })
)

export const ZtcSharedTopicReadParams = lazyZodSchema(() =>
  z.strictObject({
    name: TopicNameSchema
  })
)

export const ZtcSharedTopicWriteParams = lazyZodSchema(() =>
  z.strictObject({
    name: TopicNameSchema,
    content: z.string().max(200_000),
    ...pelagoBotCallerFields()
  })
)
