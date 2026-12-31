import type * as Monaco from 'monaco-editor'
import type { CodeEditorThemeChoice } from '../../../../../shared/plugins/appearance/plugin-appearance-settings-types'
import { resolveCanonicalBuiltInNebulaSelection } from '../../../../../shared/plugins/appearance/builtin-nebula-plugin-dedupe'
import type { PluginThemeRegistration } from '../../../../../shared/plugins/artifacts/plugin-theme-artifact'
import { pluginAppThemeCssFallback } from '../../../../../shared/plugins/artifacts/plugin-theme-css-fallbacks'
import { derivePluginMonacoTheme, type PluginMonacoTheme } from './plugin-monaco-theme'
import { pluginMonacoTokenRules } from './plugin-monaco-token-rules'
import { NEBULA_AURA_TOKEN_COLORS } from './nebula-aura-token-colors'
import type { AppThemePaint } from '../../../app-shell/appearance/document-theme'
import {
  safePluginThemeTokens,
  type ColorProbe
} from '../../../app-shell/appearance/plugin-theme-tokens'

type ThemeBase = 'light' | 'dark'

/** Colors for the code surfaces Orca paints itself (notebook cells, code excerpts, prompt box). */
export type CodeEditorColors = {
  background: string
  foreground: string
  mutedForeground: string
  border: string
}

/** An editor theme chosen apart from the app theme; its base can differ from the app's mode. */
export type CodeEditorThemeOverride = { base: ThemeBase; colors: CodeEditorColors }

export type CodeEditorTheme = {
  /** Null keeps Monaco's built-in vs / vs-dark. */
  monaco: PluginMonacoTheme | null
  /** Null while the editor follows the app theme. */
  override: CodeEditorThemeOverride | null
}

// Pelago's built-in default editor colors (Nebula Aura Light / Violet) plus classic Monaco fallbacks.
const NEBULA_AURA_EDITOR_COLORS: Record<ThemeBase, CodeEditorColors> = {
  light: { background: '#f2f1f8', foreground: '#2e2d3a', mutedForeground: '#5a5473', border: '#d7d6dd' },
  dark: { background: '#171320', foreground: '#e8e4f0', mutedForeground: '#a696c9', border: '#3d3945' }
}

const CLASSIC_EDITOR_COLORS: Record<ThemeBase, CodeEditorColors> = {
  light: { background: '#fffffe', foreground: '#000000', mutedForeground: '#237893', border: '#c8c8c8' },
  dark: { background: '#1e1e1e', foreground: '#d4d4d4', mutedForeground: '#858585', border: '#454545' }
}

export const PELAGO_MONACO_THEME_LIGHT = 'pelago-nebula-aura-light'
export const PELAGO_MONACO_THEME_DARK = 'pelago-nebula-aura-violet'

export function isStaticBuiltInPelagoMonacoTheme(name: string): boolean {
  return name === PELAGO_MONACO_THEME_LIGHT || name === PELAGO_MONACO_THEME_DARK
}

const NEBULA_AURA_ACCENT_TOKENS: Record<ThemeBase, Record<string, string>> = {
  light: { '--accent': '#eee6f2', '--ring': '#9b59b6', '--popover': '#faf9fd', '--text-link': '#7c3f9e' },
  dark: { '--accent': '#372135', '--ring': '#e06baa', '--popover': '#241e35', '--text-link': '#e06baa' }
}

// WCAG AA (>= 4.5:1 on #f2f1f8) calibrated light-mode overrides preserving Nebula Aura hue family.
const NEBULA_AURA_LIGHT_AA_TOKEN_MAP: Readonly<Record<string, string>> = {
  '#9b59b6': '#7c3f9e',
  '#3d9a6e': '#21784d',
  '#c04a5a': '#b03848',
  '#c07840': '#94541f',
  '#9a8a2e': '#746515'
}

function resolveNebulaTokenColor(base: ThemeBase, value: string): string {
  if (base !== 'light') {
    return value
  }
  return NEBULA_AURA_LIGHT_AA_TOKEN_MAP[value.trim().toLowerCase()] ?? value
}

export function buildBuiltInNebulaMonacoThemeData(
  base: ThemeBase
): Monaco.editor.IStandaloneThemeData {
  const c = NEBULA_AURA_EDITOR_COLORS[base]
  const a = NEBULA_AURA_ACCENT_TOKENS[base]
  const bracketColors: Record<string, string> =
    base === 'light'
      ? {
          'editorBracketHighlight.foreground1': '#7c3f9e',
          'editorBracketHighlight.foreground2': '#176fa3',
          'editorBracketHighlight.foreground3': '#21784d',
          'editorBracketHighlight.foreground4': '#94541f',
          'editorBracketHighlight.foreground5': '#6b5bd4',
          'editorBracketHighlight.foreground6': '#b03848'
        }
      : {
          'editorBracketHighlight.foreground1': '#e06baa',
          'editorBracketHighlight.foreground2': '#67cfe9',
          'editorBracketHighlight.foreground3': '#6ee7a8',
          'editorBracketHighlight.foreground4': '#e8dc78',
          'editorBracketHighlight.foreground5': '#a78bfa',
          'editorBracketHighlight.foreground6': '#f07188'
        }
  return {
    base: base === 'dark' ? 'vs-dark' : 'vs',
    inherit: true,
    rules: pluginMonacoTokenRules(NEBULA_AURA_TOKEN_COLORS[base], (value) =>
      resolveNebulaTokenColor(base, value)
    ),
    colors: {
      'editor.background': c.background,
      'editor.foreground': c.foreground,
      'editorGutter.background': c.background,
      'minimap.background': c.background,
      'editorLineNumber.foreground': c.mutedForeground,
      'editorLineNumber.activeForeground': c.foreground,
      'editorCursor.foreground': a['--ring'],
      'editor.selectionBackground': `${a['--ring']}4d`,
      'editor.inactiveSelectionBackground': `${a['--ring']}26`,
      'editor.lineHighlightBackground': a['--accent'],
      'editorWidget.background': a['--popover'],
      'editorSuggestWidget.background': a['--popover'],
      'editorWidget.border': c.border,
      'textLink.foreground': a['--text-link'],
      'textLink.activeForeground': a['--text-link'],
      ...bracketColors
    }
  }
}

export function defineBuiltInPelagoMonacoThemes(monacoApi: {
  editor: {
    defineTheme: (themeName: string, themeData: Monaco.editor.IStandaloneThemeData) => void
  }
}): void {
  monacoApi.editor.defineTheme(PELAGO_MONACO_THEME_LIGHT, buildBuiltInNebulaMonacoThemeData('light'))
  monacoApi.editor.defineTheme(PELAGO_MONACO_THEME_DARK, buildBuiltInNebulaMonacoThemeData('dark'))
}

let cachedStaticNebulaThemes: Record<ThemeBase, PluginMonacoTheme> | null = null

function staticBuiltInNebulaMonacoTheme(base: ThemeBase): PluginMonacoTheme {
  cachedStaticNebulaThemes ??= {
    light: {
      name: PELAGO_MONACO_THEME_LIGHT,
      data: buildBuiltInNebulaMonacoThemeData('light')
    },
    dark: {
      name: PELAGO_MONACO_THEME_DARK,
      data: buildBuiltInNebulaMonacoThemeData('dark')
    }
  }
  return cachedStaticNebulaThemes[base]
}

function builtInEditorColors(
  base: ThemeBase,
  builtInPalette: 'archipelago' | 'classic' = 'archipelago'
): CodeEditorColors {
  return builtInPalette === 'classic' ? CLASSIC_EDITOR_COLORS[base] : NEBULA_AURA_EDITOR_COLORS[base]
}

/** A saved choice's theme; null follows the app. Keeps cross-mode/Classic Nebula Aura overrides intact. */
export function findCodeEditorTheme(
  choice: CodeEditorThemeChoice | null | undefined,
  themes: readonly PluginThemeRegistration[],
  builtInPalette: 'archipelago' | 'classic' = 'archipelago'
): ThemeBase | PluginThemeRegistration | null {
  if (choice === 'light' || choice === 'dark') {
    return choice
  }
  const canonicalNebula = resolveCanonicalBuiltInNebulaSelection(choice)
  if (canonicalNebula && builtInPalette !== 'classic') {
    return canonicalNebula.base
  }
  return themes.find((theme) => theme.id === choice) ?? null
}

/** A token as main.css would paint it from these tokens: the theme's value, else its CSS fallback. */
function readThemeToken(
  tokens: Readonly<Record<string, string>>,
  base: ThemeBase,
  token: string
): string {
  if (tokens[token]) {
    return tokens[token]
  }
  const rule = pluginAppThemeCssFallback(token, base)
  const read = (source: string): string => readThemeToken(tokens, base, source)
  if (!rule) {
    return ''
  }
  if ('tint' in rule) {
    const hue = read(rule.tint)
    const into = rule.into ? read(rule.into) : 'transparent'
    return hue && into ? `color-mix(in srgb, ${hue} ${rule.percent}%, ${into})` : ''
  }
  if ('mixForeground' in rule) {
    const foreground = read('--foreground')
    const into = read(rule.into ?? '--background')
    return foreground && into
      ? `color-mix(in srgb, ${foreground} ${rule.mixForeground}%, ${into})`
      : ''
  }
  return rule.map(read).find(Boolean) ?? ''
}

function monacoColors(
  theme: PluginMonacoTheme,
  base: ThemeBase,
  builtInPalette: 'archipelago' | 'classic' = 'archipelago'
): CodeEditorColors {
  const colors = theme.data.colors
  const fallback = builtInEditorColors(base, builtInPalette)
  return {
    background: colors['editor.background'] ?? fallback.background,
    foreground: colors['editor.foreground'] ?? fallback.foreground,
    mutedForeground: colors['editorLineNumber.foreground'] ?? fallback.mutedForeground,
    border: colors['editorWidget.border'] ?? fallback.border
  }
}

/** The theme every Monaco surface uses for the app's current mode. */
export function resolveCodeEditorTheme(input: {
  dark: boolean
  /** The app theme painted for this mode (a plugin's or Match Terminal's), if any. */
  appTheme: (AppThemePaint & Pick<PluginThemeRegistration, 'tokenColors'>) | null
  selected: ThemeBase | PluginThemeRegistration | null
  /** The tokens the app theme painted, after its contrast check. */
  appPainted: Readonly<Record<string, string>>
  /** A painted document CSS variable, for following the app theme. */
  readDocument: (token: string) => string
  probe: ColorProbe
  /** Built-in surface palette; default (`'archipelago'`) uses built-in Nebula Aura Light / Violet. */
  builtInPalette?: 'archipelago' | 'classic'
}): CodeEditorTheme {
  const { appTheme, selected } = input
  const palette = input.builtInPalette ?? 'archipelago'
  const useBuiltInNebula = palette !== 'classic'
  const appBase: ThemeBase = input.dark ? 'dark' : 'light'
  const sameAsApp =
    selected === null ||
    (typeof selected === 'string'
      ? selected === appBase && !appTheme
      : selected.id === appTheme?.id)
  if (sameAsApp) {
    return {
      // Why static built-in theme: monaco-setup pre-registers pelago-nebula-aura-* synchronously,
      // avoiding an async orca-plugin-<hash> swap on first paint when no plugin theme is active.
      monaco: appTheme
        ? derivePluginMonacoTheme({
            base: appTheme.base,
            read: input.readDocument,
            painted: input.appPainted,
            probe: input.probe,
            tokenColors: appTheme.tokenColors
          })
        : useBuiltInNebula
          ? staticBuiltInNebulaMonacoTheme(appBase)
          : null,
      override: null
    }
  }
  if (typeof selected === 'string') {
    const colors = builtInEditorColors(selected, palette)
    const monaco = useBuiltInNebula ? staticBuiltInNebulaMonacoTheme(selected) : null
    return { monaco, override: { base: selected, colors } }
  }
  // Why the theme's own tokens: the document shows the app theme. The same contrast gate as an
  // app theme drops unreadable ones; no built-ins, as the derivation has its own fallbacks.
  const tokens = safePluginThemeTokens(selected.tokens, selected.base, {}, input.probe)
  const monaco = derivePluginMonacoTheme({
    base: selected.base,
    read: (token) => readThemeToken(tokens, selected.base, token),
    painted: tokens,
    probe: input.probe,
    tokenColors: selected.tokenColors
  })
  return {
    monaco,
    override: {
      base: selected.base,
      colors: monaco
        ? monacoColors(monaco, selected.base, palette)
        : builtInEditorColors(selected.base, palette)
    }
  }
}

const COLOR_PROPERTIES = [
  ['background', '--code-editor-background'],
  ['foreground', '--code-editor-foreground'],
  ['mutedForeground', '--code-editor-muted-foreground'],
  ['border', '--code-editor-border']
] as const

type CodeEditorColorsRoot = Pick<HTMLElement, 'dataset'> & {
  style: Pick<CSSStyleDeclaration, 'setProperty' | 'removeProperty'>
}

/** Publishes an override's colors on the root; `.code-editor-colors` surfaces read them. */
export function paintCodeEditorColors(
  override: CodeEditorThemeOverride | null,
  root: CodeEditorColorsRoot = document.documentElement
): void {
  for (const [key, property] of COLOR_PROPERTIES) {
    if (override) {
      root.style.setProperty(property, override.colors[key])
    } else {
      root.style.removeProperty(property)
    }
  }
  if (override) {
    root.dataset.codeEditorTheme = override.base
  } else {
    delete root.dataset.codeEditorTheme
  }
}
