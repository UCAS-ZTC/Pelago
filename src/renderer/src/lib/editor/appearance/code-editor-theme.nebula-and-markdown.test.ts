import { describe, expect, it, vi } from 'vitest'
import type { PluginThemeRegistration } from '../../../../../shared/plugins/artifacts/plugin-theme-artifact'
import { NEBULA_AURA_PLUGIN_KEY } from '../../../../../shared/plugins/appearance/builtin-nebula-plugin-dedupe'
import {
  buildBuiltInNebulaMonacoThemeData,
  findCodeEditorTheme,
  PELAGO_MONACO_THEME_DARK,
  PELAGO_MONACO_THEME_LIGHT,
  resolveCodeEditorTheme
} from './code-editor-theme'
import { createMarkdownTokensProvider } from '@/lib/monaco-languages/markdown-textmate-tokens'

vi.mock('@/lib/monaco-languages/textmate-token-provider', () => ({
  loadEditorCore: vi.fn(async () => ({
    core: {
      loadLanguage: vi.fn(async () => {}),
      getLanguage: vi.fn()
    }
  })),
  createTokensProvider: vi.fn(() => ({}))
}))

const NEBULA_LIGHT_PLUGIN: PluginThemeRegistration = {
  id: `plugin:${NEBULA_AURA_PLUGIN_KEY}/nebula-aura-light`,
  pluginKey: NEBULA_AURA_PLUGIN_KEY,
  pluginName: 'Nebula Aura',
  label: 'Nebula Aura Light',
  base: 'light',
  revision: '1',
  tokens: { '--background': '#f2f1f8', '--foreground': '#2e2d3a' }
}

const THIRD_PARTY_DARK: PluginThemeRegistration = {
  id: 'plugin:other.pack/midnight-dark',
  pluginKey: 'other.pack',
  pluginName: 'Other',
  label: 'Midnight Dark',
  base: 'dark',
  revision: '1',
  tokens: { '--background': '#0f172a', '--foreground': '#e2e8f0' }
}

describe('code-editor-theme cross-mode Nebula override and Markdown fallback token rules', () => {
  it('preserves light editor override when dark mode selects Nebula Aura Light plugin ID', () => {
    const selected = findCodeEditorTheme(NEBULA_LIGHT_PLUGIN.id, [NEBULA_LIGHT_PLUGIN], 'archipelago')
    expect(selected).toBe('light')

    const resolved = resolveCodeEditorTheme({
      dark: true,
      appTheme: null,
      selected,
      appPainted: {},
      readDocument: () => '',
      probe: () => [20, 20, 30, 1],
      builtInPalette: 'archipelago'
    })
    expect(resolved.override?.base).toBe('light')
    expect(resolved.monaco?.name).toBe(PELAGO_MONACO_THEME_LIGHT)
  })

  it('preserves explicit Nebula Aura Violet plugin under Classic palette and over third-party dark app theme', () => {
    const nebulaViolet: PluginThemeRegistration = {
      id: `plugin:${NEBULA_AURA_PLUGIN_KEY}/nebula-aura-violet`,
      pluginKey: NEBULA_AURA_PLUGIN_KEY,
      pluginName: 'Nebula Aura',
      label: 'Nebula Aura Violet',
      base: 'dark',
      revision: '1',
      tokens: { '--background': '#171320', '--foreground': '#e8e4f0' }
    }

    // Under archipelago + 3rd party dark app theme, selecting Nebula Violet stays an explicit override (not sameAsApp).
    const archSelected = findCodeEditorTheme(nebulaViolet.id, [nebulaViolet], 'archipelago')
    expect(archSelected).toBe('dark')
    const archResolved = resolveCodeEditorTheme({
      dark: true,
      appTheme: THIRD_PARTY_DARK,
      selected: archSelected,
      appPainted: THIRD_PARTY_DARK.tokens,
      readDocument: () => '#0f172a',
      probe: () => [15, 23, 42, 1],
      builtInPalette: 'archipelago'
    })
    expect(archResolved.override?.base).toBe('dark')
    expect(archResolved.monaco?.name).toBe(PELAGO_MONACO_THEME_DARK)

    // Under classic palette, the plugin registration itself is returned.
    const classicSelected = findCodeEditorTheme(nebulaViolet.id, [nebulaViolet], 'classic')
    expect(classicSelected).toBe(nebulaViolet)
  })

  it('defines Markdown fallback token rules for built-in Nebula Aura Monaco themes too', async () => {
    const defined = new Map<string, { rules: { token: string; foreground?: string }[] }>()
    const fakeMonaco = {
      editor: {
        defineTheme: vi.fn((name: string, data: { rules: { token: string; foreground?: string }[] }) => {
          defined.set(name, data)
        })
      },
      languages: {
        setTokensProvider: vi.fn()
      }
    }

    await createMarkdownTokensProvider(fakeMonaco)

    expect(defined.has(PELAGO_MONACO_THEME_DARK)).toBe(true)
    expect(defined.has(PELAGO_MONACO_THEME_LIGHT)).toBe(true)

    const baseDarkTokens = new Set(buildBuiltInNebulaMonacoThemeData('dark').rules.map((r) => r.token))
    const mergedDarkTokens = new Set(defined.get(PELAGO_MONACO_THEME_DARK)?.rules.map((r) => r.token) ?? [])
    const vsDarkMdTokens = (defined.get('vs-dark')?.rules ?? [])
      .map((r) => r.token)
      .filter((token) => token.startsWith('md.') && !baseDarkTokens.has(token))

    expect(vsDarkMdTokens.length).toBeGreaterThan(0)
    expect(mergedDarkTokens.size).toBeGreaterThan(baseDarkTokens.size)
    // Dark+ fallback markdown tokens missing from Nebula Aura (e.g. md.markup.strikethrough / md.punctuation.definition.list.begin.markdown) are merged.
    expect(vsDarkMdTokens.some((token) => mergedDarkTokens.has(token))).toBe(true)
  })
})
