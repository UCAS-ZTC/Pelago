// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import type { PluginThemeRegistration } from '../../../../shared/plugins/artifacts/plugin-theme-artifact'
import { NEBULA_AURA_PLUGIN_KEY } from '../../../../shared/plugins/appearance/builtin-nebula-plugin-dedupe'
import { setPelagoBuiltInPalette } from '@/pelago-shell/pelago-atelier-preferences'
import { useAppStore } from '@/store/index'
import { usePluginThemeStore } from '@/store/plugins/appearance/plugin-themes'
import { useAppThemePaint } from './use-app-theme-paint'

const NEBULA_VIOLET: PluginThemeRegistration = {
  id: `plugin:${NEBULA_AURA_PLUGIN_KEY}/nebula-aura-violet`,
  pluginKey: NEBULA_AURA_PLUGIN_KEY,
  pluginName: 'Nebula Aura',
  label: 'Nebula Aura Violet',
  base: 'dark',
  revision: '1',
  tokens: {
    '--background': '#171320',
    '--foreground': '#e8e4f0',
    '--primary': '#e06baa'
  }
}

const initialStore = useAppStore.getState()
const initialThemes = usePluginThemeStore.getState()

beforeEach(() => {
  useAppStore.setState(initialStore, true)
  usePluginThemeStore.setState(initialThemes, true)
  document.documentElement.classList.add('dark')
  setPelagoBuiltInPalette('classic')
})

afterEach(() => {
  cleanup()
  document.documentElement.classList.remove('dark')
  setPelagoBuiltInPalette('archipelago')
  useAppStore.setState(initialStore, true)
  usePluginThemeStore.setState(initialThemes, true)
})

describe('useAppThemePaint Classic palette explicit Nebula plugin theme', () => {
  it('paints an explicit Nebula Aura Violet plugin theme when Classic built-in palette is selected', () => {
    usePluginThemeStore.setState({
      entries: [NEBULA_VIOLET],
      loaded: true
    })
    useAppStore.setState({
      settings: {
        theme: 'dark',
        appearanceBuiltInPalette: 'classic',
        pluginAppThemeDark: NEBULA_VIOLET.id
      } as unknown as GlobalSettings
    })

    const { result } = renderHook(() => useAppThemePaint())
    expect(result.current.pluginTheme?.id).toBe(NEBULA_VIOLET.id)
    expect(result.current.appTheme?.id).toBe(NEBULA_VIOLET.id)
  })
})
