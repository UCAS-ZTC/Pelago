// Zero-dependency seed templates for shared bot SOUL.md and MEMORY.md files.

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
