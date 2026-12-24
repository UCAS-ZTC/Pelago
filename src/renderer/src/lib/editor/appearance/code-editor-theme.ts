import type * as Monaco from 'monaco-editor'
import type { CodeEditorThemeChoice } from '../../../../../shared/plugins/appearance/plugin-appearance-settings-types'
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

const NEBULA_AURA_ACCENT_TOKENS: Record<ThemeBase, Record<string, string>> = {
  light: { '--accent': '#eee6f2', '--ring': '#9b59b6', '--popover': '#faf9fd', '--text-link': '#7c3f9e' },
  dark: { '--accent': '#372135', '--ring': '#e06baa', '--popover': '#241e35', '--text-link': '#e06baa' }
}

function readNebulaToken(base: ThemeBase, token: string): string {
  const c = NEBULA_AURA_EDITOR_COLORS[base]
  const map: Record<string, string> = {
    '--background': c.background,
    '--editor-surface': c.background,
    '--foreground': c.foreground,
    '--muted-foreground': c.mutedForeground,
    '--border': c.border,
    ...NEBULA_AURA_ACCENT_TOKENS[base]
  }
  return map[token] ?? ''
}

export function buildBuiltInNebulaMonacoThemeData(
  base: ThemeBase
): Monaco.editor.IStandaloneThemeData {
  const c = NEBULA_AURA_EDITOR_COLORS[base]
  const a = NEBULA_AURA_ACCENT_TOKENS[base]
  return {
    base: base === 'dark' ? 'vs-dark' : 'vs',
    inherit: true,
    rules: pluginMonacoTokenRules(NEBULA_AURA_TOKEN_COLORS[base], (value) => value),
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
      'textLink.activeForeground': a['--text-link']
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

function builtInEditorColors(
  base: ThemeBase,
  builtInPalette: 'archipelago' | 'classic' = 'archipelago'
): CodeEditorColors {
  return builtInPalette === 'classic' ? CLASSIC_EDITOR_COLORS[base] : NEBULA_AURA_EDITOR_COLORS[base]
}

/** A saved choice's theme; null follows the app, also for a disabled or removed plugin. */
export function findCodeEditorTheme(
  choice: CodeEditorThemeChoice | null | undefined,
  themes: readonly PluginThemeRegistration[]
): ThemeBase | PluginThemeRegistration | null {
  if (choice === 'light' || choice === 'dark') {
    return choice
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

function builtInNebulaMonacoTheme(
  base: ThemeBase,
  readDocument: (token: string) => string,
  probe: ColorProbe
): PluginMonacoTheme | null {
  const link = readDocument('--text-link').trim()
  return derivePluginMonacoTheme({
    base,
    read: readDocument,
    painted: link ? { '--text-link': link } : {},
    probe,
    tokenColors: NEBULA_AURA_TOKEN_COLORS[base]
  })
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
      // Why read the document: a followed editor matches what was painted, built-ins included.
      monaco: appTheme
        ? derivePluginMonacoTheme({
            base: appTheme.base,
            read: input.readDocument,
            painted: input.appPainted,
            probe: input.probe,
            tokenColors: appTheme.tokenColors
          })
        : useBuiltInNebula
          ? builtInNebulaMonacoTheme(appBase, input.readDocument, input.probe)
          : null,
      override: null
    }
  }
  if (typeof selected === 'string') {
    const colors = builtInEditorColors(selected, palette)
    const monaco = useBuiltInNebula
      ? derivePluginMonacoTheme({
          base: selected,
          read: (token) => readNebulaToken(selected, token),
          painted: { '--text-link': NEBULA_AURA_ACCENT_TOKENS[selected]['--text-link'] },
          probe: input.probe,
          tokenColors: NEBULA_AURA_TOKEN_COLORS[selected]
        })
      : null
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
