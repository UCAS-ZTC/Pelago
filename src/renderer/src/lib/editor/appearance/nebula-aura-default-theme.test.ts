// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { contrastRatio, hexToRgb, type Rgba } from '../../../../../shared/color/rgba-contrast'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { DEFAULT_TERMINAL_THEMES } from '../../../../../shared/terminal-themes/defaults'
import {
  DEFAULT_TERMINAL_DIVIDER_DARK,
  DEFAULT_TERMINAL_DIVIDER_LIGHT,
  DEFAULT_TERMINAL_THEME_DARK,
  DEFAULT_TERMINAL_THEME_LIGHT,
  LEGACY_DEFAULT_TERMINAL_DIVIDER_DARK,
  LEGACY_DEFAULT_TERMINAL_DIVIDER_LIGHT
} from '../../../../../shared/terminal-themes/terminal-theme-defaults'
import { useSplitDividerSetting } from '@/hooks/theme/use-split-divider-setting'
import {
  DEFAULT_TERMINAL_DIVIDER_DARK as RENDERER_DIVIDER_DARK,
  DEFAULT_TERMINAL_DIVIDER_LIGHT as RENDERER_DIVIDER_LIGHT
} from '@/lib/terminal/appearance/terminal-theme'
import { createTerminalPaneManagerOptions } from '@/components/terminal-pane/mounting/terminal-pane-manager-options'
import { setPelagoBuiltInPalette } from '@/pelago-shell/pelago-atelier-preferences'
import { useCodeEditorThemeStore } from '@/store/appearance/code-editor-theme'
import { useThemeBackgroundStore } from '@/store/appearance/theme-background'
import { useAppStore } from '@/store/index'
import {
  isStaticBuiltInPelagoMonacoTheme,
  PELAGO_MONACO_THEME_DARK,
  PELAGO_MONACO_THEME_LIGHT,
  resolveCodeEditorTheme
} from './code-editor-theme'
import { NEBULA_AURA_TOKEN_COLORS } from './nebula-aura-token-colors'
import { useMonacoTheme } from './use-monaco-theme'

const readJson = (relPath: string): unknown =>
  JSON.parse(readFileSync(resolve(process.cwd(), relPath), 'utf8'))

const probe = (value: string): Rgba | null => {
  const trimmed = value.trim()
  return /^#[0-9a-f]{6}$/i.test(trimmed) ? hexToRgb(trimmed) : null
}

const initialStoreState = useAppStore.getState()

beforeEach(() => {
  window.localStorage.clear()
  document.documentElement.style.removeProperty('--split-divider-setting')
  useAppStore.setState(initialStoreState, true)
  useCodeEditorThemeStore.setState({ monaco: null, override: null })
  setPelagoBuiltInPalette('archipelago', { persist: false })
})

afterEach(() => {
  cleanup()
  document.documentElement.style.removeProperty('--split-divider-setting')
  useAppStore.setState(initialStoreState, true)
})

describe('built-in Nebula Aura Light & Violet defaults', () => {
  it('sets Nebula Aura Violet and Light as default terminal themes and unified divider defaults', () => {
    expect(DEFAULT_TERMINAL_THEME_DARK).toBe('Nebula Aura Violet')
    expect(DEFAULT_TERMINAL_THEME_LIGHT).toBe('Nebula Aura Light')
    expect(DEFAULT_TERMINAL_DIVIDER_DARK).toBe('#3d3945')
    expect(DEFAULT_TERMINAL_DIVIDER_LIGHT).toBe('#d7d6dd')
    expect(RENDERER_DIVIDER_DARK).toBe(DEFAULT_TERMINAL_DIVIDER_DARK)
    expect(RENDERER_DIVIDER_LIGHT).toBe(DEFAULT_TERMINAL_DIVIDER_LIGHT)

    const defaults = getDefaultSettings('/Users/test')
    expect(defaults.terminalDividerColorDark).toBe(DEFAULT_TERMINAL_DIVIDER_DARK)
    expect(defaults.terminalDividerColorLight).toBe(DEFAULT_TERMINAL_DIVIDER_LIGHT)
    expect(defaults.terminalNebulaAuraDefaultsMigrated).toBe(true)
    expect(defaults.appearanceBuiltInPalette).toBe('nebula-aura')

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

  it('returns pre-registered static Nebula Aura Monaco themes directly with zero async swap', () => {
    const light = resolveCodeEditorTheme({
      dark: false,
      appTheme: null,
      selected: null,
      appPainted: {},
      readDocument: () => '',
      probe,
      builtInPalette: 'archipelago'
    })
    expect(light.monaco?.name).toBe(PELAGO_MONACO_THEME_LIGHT)
    expect(isStaticBuiltInPelagoMonacoTheme(light.monaco?.name ?? '')).toBe(true)
    expect(light.monaco?.data.base).toBe('vs')
    expect(light.monaco?.data.colors['editor.background']).toBe('#f2f1f8')
    expect(light.monaco?.data.colors['textLink.foreground']).toBe('#7c3f9e')
    expect(light.monaco?.data.rules.length).toBeGreaterThan(20)

    const dark = resolveCodeEditorTheme({
      dark: true,
      appTheme: null,
      selected: null,
      appPainted: {},
      readDocument: () => '',
      probe,
      builtInPalette: 'archipelago'
    })
    expect(dark.monaco?.name).toBe(PELAGO_MONACO_THEME_DARK)
    expect(isStaticBuiltInPelagoMonacoTheme(dark.monaco?.name ?? '')).toBe(true)
    expect(dark.monaco?.data.base).toBe('vs-dark')
    expect(dark.monaco?.data.colors['editor.background']).toBe('#171320')
    expect(dark.monaco?.data.colors['textLink.foreground']).toBe('#e06baa')
    expect(dark.monaco?.data.rules.length).toBeGreaterThan(20)

    // Before and after store resolution, useMonacoTheme returns the identical static theme name.
    const { result, rerender } = renderHook(({ isDark }) => useMonacoTheme(isDark), {
      initialProps: { isDark: true }
    })
    expect(result.current).toBe(PELAGO_MONACO_THEME_DARK)
    act(() => {
      useCodeEditorThemeStore.setState(dark)
    })
    rerender({ isDark: true })
    expect(result.current).toBe(PELAGO_MONACO_THEME_DARK)
    expect(result.current).not.toMatch(/^orca-plugin-/)

    // P2 #9: explicit isDarkOverride wins over static built-in store theme when no editor override is active.
    rerender({ isDark: false })
    expect(result.current).toBe(PELAGO_MONACO_THEME_LIGHT)

    // Explicit editor theme override still wins over isDarkOverride.
    act(() => {
      useCodeEditorThemeStore.setState({
        monaco: dark.monaco,
        override: {
          base: 'dark',
          colors: { background: '#171320', foreground: '#e8e4f0', mutedForeground: '#a696c9', border: '#3d3945' }
        }
      })
    })
    rerender({ isDark: false })
    expect(result.current).toBe(PELAGO_MONACO_THEME_DARK)

    const classic = resolveCodeEditorTheme({
      dark: true,
      appTheme: null,
      selected: null,
      appPainted: {},
      readDocument: () => '',
      probe,
      builtInPalette: 'classic'
    })
    expect(classic.monaco).toBeNull()
  })

  it('treats both current and legacy default terminal dividers as unset in useSplitDividerSetting', () => {
    const base = getDefaultSettings('/Users/test')
    const { rerender } = renderHook(() => useSplitDividerSetting())

    for (const [theme, dividerDark, dividerLight] of [
      ['dark', DEFAULT_TERMINAL_DIVIDER_DARK, DEFAULT_TERMINAL_DIVIDER_LIGHT],
      ['dark', LEGACY_DEFAULT_TERMINAL_DIVIDER_DARK, LEGACY_DEFAULT_TERMINAL_DIVIDER_LIGHT],
      ['light', DEFAULT_TERMINAL_DIVIDER_DARK, DEFAULT_TERMINAL_DIVIDER_LIGHT],
      ['light', LEGACY_DEFAULT_TERMINAL_DIVIDER_DARK, LEGACY_DEFAULT_TERMINAL_DIVIDER_LIGHT]
    ] as const) {
      act(() => {
        useAppStore.setState({
          settings: {
            ...base,
            theme,
            terminalDividerColorDark: dividerDark,
            terminalDividerColorLight: dividerLight
          }
        })
      })
      rerender()
      expect(document.documentElement.style.getPropertyValue('--split-divider-setting')).toBe('')
    }

    act(() => {
      useAppStore.setState({
        settings: { ...base, theme: 'dark', terminalDividerColorDark: '#ff00aa' }
      })
    })
    rerender()
    expect(document.documentElement.style.getPropertyValue('--split-divider-setting')).toBe(
      '#ff00aa'
    )
  })

  it('computes initial terminal minimumContrastRatio from opaque background even when backdrop is active (P2 #10)', () => {
    const lightSettings = { ...getDefaultSettings('/Users/test'), theme: 'light' as const }
    const win = window as unknown as { api?: unknown }
    const prevApi = win.api
    win.api = { platform: { get: () => ({ platform: 'win32', osRelease: '10.0.22631' }) } }
    useThemeBackgroundStore.setState({ active: true })
    try {
      const options = createTerminalPaneManagerOptions({
        deps: {
          tabId: 'tab-1',
          worktreeId: 'wt-1',
          settingsRef: { current: lightSettings },
          managerRef: { current: null },
          paneTransportsRef: { current: new Map() },
          panePtyBindingsRef: { current: new Map() },
          isVisibleRef: { current: true },
          effectiveMacOptionAsAltRef: { current: 'false' },
          requestOpenLinksInAppPreference: () => Promise.resolve(false),
          resolveExternalPaneDropTarget: () => null,
          onExternalPaneDrop: () => {},
          persistLayoutSnapshot: () => {},
          syncExpandedLayout: () => {},
          updateTabTitle: () => {}
        },
        ptyDeps: { startup: null },
        startupCwd: '/Users/test',
        releaseWebviewDragPassthrough: { current: null },
        linkDeps: {},
        shouldPersistLayout: () => false,
        syncCanExpandState: () => {},
        syncPaneCount: () => {},
        syncPaneLayoutRevision: () => {},
        queueResizeAll: () => {},
        getPaneLinkCwd: () => '/Users/test',
        getHttpLinkSourceOwnerForPane: () => ({ kind: 'local' }),
        getLinkActionContext: () => ({}),
        getHttpLinkActionDestinations: () => [],
        getUrlOpenLinkHint: () => ''
      } as never)

      const termOpts = options.terminalOptions?.(1)
      expect(termOpts?.allowTransparency).toBe(true)
      expect(termOpts?.theme?.background).toBe('rgba(242, 241, 248, 0)')
      // Light background requires 4.5 contrast floor (not dark's 3.0 from parsing alpha-0 as black).
      expect(termOpts?.minimumContrastRatio).toBe(4.5)
    } finally {
      useThemeBackgroundStore.setState({ active: false })
      win.api = prevApi
    }
  })

  it('[R1-40] meets WCAG 2.1 AA (>= 4.5:1) for all Nebula Aura Light Monaco syntax & bracket tokens and defines Switch tokens', () => {
    const light = resolveCodeEditorTheme({
      dark: false,
      appTheme: null,
      selected: null,
      appPainted: {},
      readDocument: () => '',
      probe,
      builtInPalette: 'archipelago'
    })
    const bgHex = light.monaco?.data.colors['editor.background'] ?? '#f2f1f8'
    const bgRgb = hexToRgb(bgHex)
    const tokenRatio = (fg: string): number => contrastRatio(hexToRgb(fg), bgRgb)

    const rules = light.monaco?.data.rules ?? []
    expect(rules.length).toBeGreaterThan(20)
    for (const rule of rules) {
      if (!rule.foreground) {
        continue
      }
      const ratio = tokenRatio(rule.foreground)
      expect(ratio, `token ${rule.token} (${rule.foreground}) on ${bgHex}`).toBeGreaterThanOrEqual(4.5)
    }

    for (let i = 1; i <= 6; i += 1) {
      const color = light.monaco?.data.colors[`editorBracketHighlight.foreground${i}`]
      expect(color, `editorBracketHighlight.foreground${i}`).toBeTruthy()
      const ratio = tokenRatio(color!)
      expect(ratio, `bracket ${i} (${color}) on ${bgHex}`).toBeGreaterThanOrEqual(4.5)
    }

    const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/assets/pelago-theme.css'), 'utf8')
    expect(css).toContain('--switch-checked-bg:')
    expect(css).toContain('--switch-checked-thumb:')
    expect(css).toContain('--switch-unchecked-bg:')
  })
})
