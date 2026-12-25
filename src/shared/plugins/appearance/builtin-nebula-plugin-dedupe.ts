import {
  DEFAULT_TERMINAL_THEME_DARK,
  DEFAULT_TERMINAL_THEME_LIGHT
} from '../../terminal-themes/terminal-theme-defaults'

export const NEBULA_AURA_PLUGIN_KEY = 'stablyai.orca-nebula-aura-theme'

export type CanonicalBuiltInNebulaSelection = {
  kind: 'light' | 'violet'
  base: 'light' | 'dark'
  terminalThemeName: string
}

const CANONICAL_BY_SLUG: Record<string, CanonicalBuiltInNebulaSelection> = {
  'nebula-aura-light': {
    kind: 'light',
    base: 'light',
    terminalThemeName: DEFAULT_TERMINAL_THEME_LIGHT
  },
  'nebula-aura-violet': {
    kind: 'violet',
    base: 'dark',
    terminalThemeName: DEFAULT_TERMINAL_THEME_DARK
  }
}

const QUALIFIED_NEBULA_RE =
  /^(?:plugin:)?stablyai\.orca-nebula-aura-theme[/:](nebula-aura-light|nebula-aura-violet)$/i

const TRAILING_SLUG_RE = /(?:^|[/:])(nebula-aura-light|nebula-aura-violet)$/i
const PLUGIN_PREFIX_RE = /^plugin:([^/:]+)[/:]/i

/** Maps redundant Nebula Aura Light/Violet plugin IDs (both `/` and `:` separators) to Pelago's
 *  built-in defaults, while leaving Nebula Aura Dark, Midnight, and third-party themes untouched. */
export function resolveCanonicalBuiltInNebulaSelection(
  idOrSlug: string | null | undefined,
  pluginKey?: string | null
): CanonicalBuiltInNebulaSelection | null {
  if (typeof idOrSlug !== 'string') {
    return null
  }
  const normalized = idOrSlug.trim().toLowerCase()
  if (!normalized) {
    return null
  }
  if (pluginKey !== undefined && pluginKey !== null) {
    if (pluginKey.trim().toLowerCase() !== NEBULA_AURA_PLUGIN_KEY) {
      return null
    }
    const prefixMatch = PLUGIN_PREFIX_RE.exec(normalized)
    if (prefixMatch && prefixMatch[1] !== NEBULA_AURA_PLUGIN_KEY) {
      return null
    }
    const slugMatch = TRAILING_SLUG_RE.exec(normalized)
    return slugMatch ? (CANONICAL_BY_SLUG[slugMatch[1]] ?? null) : null
  }
  const qualifiedMatch = QUALIFIED_NEBULA_RE.exec(normalized)
  return qualifiedMatch ? (CANONICAL_BY_SLUG[qualifiedMatch[1]] ?? null) : null
}

/** True only for Nebula Aura Light & Nebula Aura Violet contributed by the Nebula Aura plugin.
 *  Keeps `nebula-aura-dark` and `nebula-aura-midnight` visible as optional variants. */
export function isRedundantBuiltInNebulaPluginTheme(
  idOrSlug: string | null | undefined,
  pluginKey?: string | null
): boolean {
  return resolveCanonicalBuiltInNebulaSelection(idOrSlug, pluginKey) !== null
}
