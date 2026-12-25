// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppliedPluginAppThemeSnapshotMap } from '../../../../shared/plugins/appearance/applied-plugin-theme-snapshot'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import {
  getPelagoBuiltInPalette,
  migrateLegacyBuiltInPaletteToSettings,
  resetPelagoBuiltInPaletteStateForTesting,
  setPelagoBuiltInPalette,
  syncPelagoBuiltInPaletteFromSettings
} from '@/pelago-shell/pelago-atelier-preferences'
import { useCodeEditorThemeStore } from '@/store/appearance/code-editor-theme'
import { useAppStore } from '@/store/index'
import { usePluginThemeStore } from '@/store/plugins/appearance/plugin-themes'
import {
  applyPluginAppTheme,
  PLUGIN_THEME_ATTRIBUTE,
  readCachedPluginAppTheme
} from './document-theme'
import { applyStartupAppTheme } from './use-app-theme-paint'
import { useWindowAppearance } from './use-window-appearance'

const initialStoreState = useAppStore.getState()
const initialPluginStoreState = usePluginThemeStore.getState()
const win = window as unknown as { api?: unknown }
let prevApi: unknown

beforeEach(() => {
  prevApi = win.api
  window.localStorage.clear()
  resetPelagoBuiltInPaletteStateForTesting()
  document.documentElement.className = ''
  document.documentElement.removeAttribute('data-pelago-theme')
  applyPluginAppTheme(null)
  useAppStore.setState(initialStoreState, true)
  usePluginThemeStore.setState(initialPluginStoreState, true)
  useCodeEditorThemeStore.setState({ monaco: null, override: null })
})

afterEach(() => {
  cleanup()
  win.api = prevApi
  window.localStorage.clear()
  resetPelagoBuiltInPaletteStateForTesting()
  applyPluginAppTheme(null)
  useAppStore.setState(initialStoreState, true)
  usePluginThemeStore.setState(initialPluginStoreState, true)
})

describe('companion window Frame-0 and live snapshot reconciliation (P1 #4)', () => {
  it('clears stale localStorage plugin theme on Frame 0 when host authoritatively reports null', () => {
    const baseSettings: GlobalSettings = {
      ...getDefaultSettings('/Users/test'),
      theme: 'dark',
      pluginAppThemeDark: 'plugin:acme.pack/midnight'
    }
    // Seed stale partition localStorage cache from an earlier session before the plugin was disabled.
    applyPluginAppTheme({
      id: 'plugin:acme.pack/midnight',
      revision: '1',
      base: 'dark',
      tokens: { '--background': '#050510', '--foreground': '#ffffff' }
    })
    expect(readCachedPluginAppTheme()?.id).toBe('plugin:acme.pack/midnight')

    // Host authoritatively reports `{ dark: null }` (plugin is currently disabled).
    win.api = {
      plugins: {
        getAppliedAppThemeSnapshotSync: () => ({ dark: null })
      }
    }

    applyStartupAppTheme(baseSettings)
    expect(document.documentElement.getAttribute(PLUGIN_THEME_ATTRIBUTE)).toBeNull()
    expect(document.documentElement.style.getPropertyValue('--background')).toBe('')
    expect(readCachedPluginAppTheme()).toBeNull()
  })

  it('reconciles live null clears (disabled plugin) and out-of-order appliedThemeChanged before settings:changed', async () => {
    let listener: ((map: AppliedPluginAppThemeSnapshotMap) => void) | null = null
    const pluginASnapshot = {
      id: 'plugin:acme.pack/midnight',
      revision: 'rev-a',
      base: 'dark' as const,
      tokens: { '--background': '#080814', '--foreground': '#f4f4ff' }
    }
    const pluginBSnapshot = {
      id: 'plugin:acme.pack/aurora',
      revision: 'rev-b',
      base: 'dark' as const,
      tokens: { '--background': '#0b1620', '--foreground': '#edf8ff' }
    }
    win.api = {
      plugins: {
        listThemes: vi.fn(async () => []),
        onChanged: () => () => {},
        getAppliedAppThemeSnapshotSync: () => ({ dark: pluginASnapshot }),
        onAppliedThemeChanged: (cb: (map: AppliedPluginAppThemeSnapshotMap) => void) => {
          listener = cb
          return () => {
            listener = null
          }
        }
      }
    }
    const baseSettings: GlobalSettings = {
      ...getDefaultSettings('/Users/test'),
      theme: 'dark',
      pluginAppThemeDark: 'plugin:acme.pack/midnight'
    }
    useAppStore.setState({ settings: baseSettings })
    usePluginThemeStore.setState({ entries: [], loaded: false })

    renderHook(() => useWindowAppearance())

    // Initial host snapshot paints Plugin A.
    expect(document.documentElement.getAttribute(PLUGIN_THEME_ATTRIBUTE)).toBe(
      'plugin:acme.pack/midnight'
    )

    // 1) Main disables Plugin A: broadcasts `{ dark: null }` while settings.pluginAppThemeDark is STILL non-null!
    act(() => {
      listener?.({ dark: null })
    })
    expect(document.documentElement.getAttribute(PLUGIN_THEME_ATTRIBUTE)).toBeNull()
    expect(document.documentElement.style.getPropertyValue('--background')).toBe('')

    // 2) Main switches to Plugin B: broadcast arrives BEFORE settings:changed updates pluginAppThemeDark.
    act(() => {
      listener?.({ dark: pluginBSnapshot })
    })
    expect(document.documentElement.getAttribute(PLUGIN_THEME_ATTRIBUTE)).toBeNull()

    // Now settings:changed arrives with pluginAppThemeDark = Plugin B -> stored snapshot paints immediately.
    act(() => {
      useAppStore.setState({
        settings: { ...baseSettings, pluginAppThemeDark: 'plugin:acme.pack/aurora' }
      })
    })
    await waitFor(() => {
      expect(document.documentElement.getAttribute(PLUGIN_THEME_ATTRIBUTE)).toBe(
        'plugin:acme.pack/aurora'
      )
    })
  })
})

describe('legacy built-in palette migration race & direct write store sync (P2 #8)', () => {
  it('keeps Classic while migration is in flight and only stamps migrated marker after persist succeeds', async () => {
    window.localStorage.setItem('pelago.builtInPalette.v1', 'classic')

    // First attempt fails -> must NOT stamp migrated key so retry works.
    let rejectFirst!: (reason?: unknown) => void
    const failingPersist = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectFirst = reject
        })
    )
    expect(
      migrateLegacyBuiltInPaletteToSettings(
        { appearanceBuiltInPalette: 'nebula-aura' },
        failingPersist
      )
    ).toBe('classic')
    // Stale sync during in-flight migration must NOT clobber Classic back to Nebula Aura.
    expect(syncPelagoBuiltInPaletteFromSettings('nebula-aura', true)).toBe('classic')
    expect(getPelagoBuiltInPalette()).toBe('classic')

    rejectFirst(new Error('ipc offline'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(window.localStorage.getItem('pelago.builtInPalette.migratedToSettings.v1')).toBeNull()

    // Second attempt succeeds -> stamps migrated marker after resolution.
    let resolveSecond!: () => void
    const succeedingPersist = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSecond = resolve
        })
    )
    expect(
      migrateLegacyBuiltInPaletteToSettings(
        { appearanceBuiltInPalette: 'nebula-aura' },
        succeedingPersist
      )
    ).toBe('classic')
    expect(window.localStorage.getItem('pelago.builtInPalette.migratedToSettings.v1')).toBeNull()

    resolveSecond()
    await waitFor(() => {
      expect(window.localStorage.getItem('pelago.builtInPalette.migratedToSettings.v1')).toBe('1')
    })
  })

  it('updates useAppStore with settings returned by settings.set on direct setPelagoBuiltInPalette calls', async () => {
    const initial = getDefaultSettings('/Users/test')
    const updated: GlobalSettings = { ...initial, appearanceBuiltInPalette: 'classic' }
    useAppStore.setState({ settings: initial })
    win.api = {
      settings: {
        set: vi.fn(async () => updated)
      }
    }

    setPelagoBuiltInPalette('classic')
    // While settings.set is still in flight, stale store value must not snap palette back.
    expect(syncPelagoBuiltInPaletteFromSettings('nebula-aura', true)).toBe('classic')

    await waitFor(() => {
      expect(useAppStore.getState().settings?.appearanceBuiltInPalette).toBe('classic')
    })
  })
})
