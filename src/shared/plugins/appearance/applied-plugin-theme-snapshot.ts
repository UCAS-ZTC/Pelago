import { PLUGIN_APP_THEME_TOKENS } from '../artifacts/plugin-theme-artifact'

export type AppliedPluginThemeSnapshot = {
  id: string
  revision: string
  base: 'light' | 'dark'
  tokens: Record<string, string>
}

export type AppliedPluginAppThemeSnapshotMap = {
  light?: AppliedPluginThemeSnapshot | null
  dark?: AppliedPluginThemeSnapshot | null
}

export type AppliedPluginAppThemeSnapshotUpdate = {
  slot: 'light' | 'dark'
  snapshot: AppliedPluginThemeSnapshot | null
}

export const MAX_APPLIED_PLUGIN_THEME_SNAPSHOT_STRING_LENGTH = 256

const ALLOWED_SNAPSHOT_TOKEN_KEYS = new Set<string>(PLUGIN_APP_THEME_TOKENS)

export function isAppliedPluginThemeSnapshot(value: unknown): value is AppliedPluginThemeSnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const candidate = value as Record<string, unknown>
  if (
    typeof candidate.id !== 'string' ||
    candidate.id.length === 0 ||
    candidate.id.length > MAX_APPLIED_PLUGIN_THEME_SNAPSHOT_STRING_LENGTH ||
    typeof candidate.revision !== 'string' ||
    candidate.revision.length > MAX_APPLIED_PLUGIN_THEME_SNAPSHOT_STRING_LENGTH ||
    (candidate.base !== 'light' && candidate.base !== 'dark') ||
    typeof candidate.tokens !== 'object' ||
    candidate.tokens === null ||
    Array.isArray(candidate.tokens)
  ) {
    return false
  }
  const entries = Object.entries(candidate.tokens)
  if (entries.length > PLUGIN_APP_THEME_TOKENS.length) {
    return false
  }
  return entries.every(
    ([key, tokenValue]) =>
      ALLOWED_SNAPSHOT_TOKEN_KEYS.has(key) &&
      typeof tokenValue === 'string' &&
      tokenValue.length <= MAX_APPLIED_PLUGIN_THEME_SNAPSHOT_STRING_LENGTH
  )
}

export function isAppliedPluginAppThemeSnapshotUpdate(
  value: unknown
): value is AppliedPluginAppThemeSnapshotUpdate {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const candidate = value as Record<string, unknown>
  if (candidate.slot !== 'light' && candidate.slot !== 'dark') {
    return false
  }
  return candidate.snapshot === null || isAppliedPluginThemeSnapshot(candidate.snapshot)
}
