import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hexToRgb, type Rgba } from '../../../../../shared/color/rgba-contrast'
import { DEFAULT_TERMINAL_THEMES } from '../../../../../shared/terminal-themes/defaults'
import {
  DEFAULT_TERMINAL_THEME_DARK,
  DEFAULT_TERMINAL_THEME_LIGHT
} from '../../../../../shared/terminal-themes/terminal-theme-defaults'
import { resolveCodeEditorTheme } from './code-editor-theme'
import { NEBULA_AURA_TOKEN_COLORS } from './nebula-aura-token-colors'

const readJson = (relPath: string): unknown =>
  JSON.parse(readFileSync(resolve(process.cwd(), relPath), 'utf8'))

const probe = (value: string): Rgba | null => {
  const trimmed = value.trim()
  return /^#[0-9a-f]{6}$/i.test(trimmed) ? hexToRgb(trimmed) : null
}

describe('built-in Nebula Aura Light & Violet defaults', () => {
  it('sets Nebula Aura Violet and Light as default terminal themes matching source palettes', () => {
    expect(DEFAULT_TERMINAL_THEME_DARK).toBe('Nebula Aura Violet')
    expect(DEFAULT_TERMINAL_THEME_LIGHT).toBe('Nebula Aura Light')

    const lightSrc = readJson(
      'resources/plugins/launch/stablyai.orca-nebula-aura-theme/terminal/nebula-aura-light.json'
    ) as { terminal: Record<string, string> }
    const darkSrc = readJson(
      'resources/plugins/launch/stablyai.orca-nebula-aura-theme/terminal/nebula-aura-violet.json'
    ) as { terminal: Record<string, string> }

    expect(DEFAULT_TERMINAL_THEMES['Nebula Aura Light']).toMatchObject(lightSrc.terminal)
    expect(DEFAULT_TERMINAL_THEMES['Nebula Aura Violet']).toMatchObject(darkSrc.terminal)
    // Legacy defaults remain available for existing saved profiles.
    expect(DEFAULT_TERMINAL_THEMES['Ghostty Default Style Dark']).toBeDefined()
    expect(DEFAULT_TERMINAL_THEMES['Builtin Tango Light']).toBeDefined()
  })

  it('keeps built-in tokenColors verbatim with Nebula Aura Light & Violet source themes', () => {
    const lightSrc = readJson(
      'resources/plugins/launch/stablyai.orca-nebula-aura-theme/themes/nebula-aura-light.json'
    ) as { tokenColors: unknown }
    const darkSrc = readJson(
      'resources/plugins/launch/stablyai.orca-nebula-aura-theme/themes/nebula-aura-violet.json'
    ) as { tokenColors: unknown }

    expect(NEBULA_AURA_TOKEN_COLORS.light).toEqual(lightSrc.tokenColors)
    expect(NEBULA_AURA_TOKEN_COLORS.dark).toEqual(darkSrc.tokenColors)
  })

  it('derives Nebula Aura Monaco syntax & editor colors without any plugin theme installed', () => {
    const lightVars: Record<string, string> = {
      '--background': '#f2f1f8',
      '--editor-surface': '#f2f1f8',
      '--foreground': '#2e2d3a',
      '--muted-foreground': '#5a5473',
      '--accent': '#eee6f2',
      '--ring': '#9b59b6',
      '--popover': '#faf9fd',
      '--border': '#d7d6dd',
      '--text-link': '#7c3f9e'
    }
    const darkVars: Record<string, string> = {
      '--background': '#171320',
      '--editor-surface': '#171320',
      '--foreground': '#e8e4f0',
      '--muted-foreground': '#a696c9',
      '--accent': '#372135',
      '--ring': '#e06baa',
      '--popover': '#241e35',
      '--border': '#3d3945',
      '--text-link': '#e06baa'
    }

    const light = resolveCodeEditorTheme({
      dark: false,
      appTheme: null,
      selected: null,
      appPainted: {},
      readDocument: (token) => lightVars[token] ?? '',
      probe,
      builtInPalette: 'archipelago'
    })
    expect(light.monaco?.data.base).toBe('vs')
    expect(light.monaco?.data.colors['editor.background']).toBe('#f2f1f8')
    expect(light.monaco?.data.colors['textLink.foreground']).toBe('#7c3f9e')
    expect(light.monaco?.data.rules.length).toBeGreaterThan(20)

    const dark = resolveCodeEditorTheme({
      dark: true,
      appTheme: null,
      selected: null,
      appPainted: {},
      readDocument: (token) => darkVars[token] ?? '',
      probe,
      builtInPalette: 'archipelago'
    })
    expect(dark.monaco?.data.base).toBe('vs-dark')
    expect(dark.monaco?.data.colors['editor.background']).toBe('#171320')
    expect(dark.monaco?.data.colors['textLink.foreground']).toBe('#e06baa')
    expect(dark.monaco?.data.rules.length).toBeGreaterThan(20)

    const classic = resolveCodeEditorTheme({
      dark: true,
      appTheme: null,
      selected: null,
      appPainted: {},
      readDocument: (token) => darkVars[token] ?? '',
      probe,
      builtInPalette: 'classic'
    })
    expect(classic.monaco).toBeNull()
  })
})
