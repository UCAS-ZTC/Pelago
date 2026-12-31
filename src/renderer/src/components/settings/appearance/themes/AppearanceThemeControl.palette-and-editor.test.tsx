// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import type { PluginThemeRegistration } from '../../../../../../shared/plugins/artifacts/plugin-theme-artifact'
import { NEBULA_AURA_PLUGIN_KEY } from '../../../../../../shared/plugins/appearance/builtin-nebula-plugin-dedupe'
import { setPelagoBuiltInPalette } from '@/pelago-shell/pelago-atelier-preferences'
import { usePluginThemeStore } from '@/store/plugins/appearance/plugin-themes'
import { AppearanceThemeSlotSelect, CodeEditorThemeSelect } from './AppearanceThemeControl'

vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: () => false
}))

const NEBULA_VIOLET: PluginThemeRegistration = {
  id: `plugin:${NEBULA_AURA_PLUGIN_KEY}/nebula-aura-violet`,
  pluginKey: NEBULA_AURA_PLUGIN_KEY,
  pluginName: 'Nebula Aura',
  label: 'Nebula Aura Violet',
  base: 'dark',
  revision: '1',
  tokens: { '--background': '#171320', '--foreground': '#e8e4f0' }
}

const NEBULA_LIGHT: PluginThemeRegistration = {
  id: `plugin:${NEBULA_AURA_PLUGIN_KEY}/nebula-aura-light`,
  pluginKey: NEBULA_AURA_PLUGIN_KEY,
  pluginName: 'Nebula Aura',
  label: 'Nebula Aura Light',
  base: 'light',
  revision: '1',
  tokens: { '--background': '#f2f1f8', '--foreground': '#2e2d3a' }
}

const initialThemeStore = usePluginThemeStore.getState()

beforeEach(() => {
  setPelagoBuiltInPalette('archipelago')
  usePluginThemeStore.setState({
    entries: [NEBULA_VIOLET, NEBULA_LIGHT],
    loaded: true
  })
})

afterEach(() => {
  cleanup()
  setPelagoBuiltInPalette('archipelago')
  usePluginThemeStore.setState(initialThemeStore, true)
})

describe('AppearanceThemeControl Classic palette Nebula plugin & cross-mode editor theme display', () => {
  it('displays Nebula Aura Violet plugin selection under Classic palette instead of collapsing to Built-in', () => {
    setPelagoBuiltInPalette('classic')
    render(
      <AppearanceThemeSlotSelect
        base="dark"
        label="Dark theme"
        settings={
          {
            theme: 'dark',
            appearanceBuiltInPalette: 'classic',
            pluginAppThemeDark: NEBULA_VIOLET.id,
            pelagoCloudCompatEnabled: false,
            pluginSystemEnabled: false
          } as unknown as GlobalSettings
        }
        updateSettings={vi.fn()}
      />
    )

    const trigger = screen.getByRole('combobox', { name: 'Dark theme' })
    expect(trigger.textContent).toContain('Nebula Aura Violet')
    expect(trigger.textContent).not.toBe('Built-in')
  })

  it('displays cross-mode Nebula Aura Light editor selection in dark mode instead of collapsing to Same as app theme', () => {
    setPelagoBuiltInPalette('archipelago')
    render(
      <CodeEditorThemeSelect
        base="dark"
        label="Dark editor theme"
        settings={
          {
            theme: 'dark',
            appearanceBuiltInPalette: 'archipelago',
            editorThemeDark: NEBULA_LIGHT.id
          } as unknown as GlobalSettings
        }
        updateSettings={vi.fn()}
      />
    )

    const trigger = screen.getByRole('combobox', { name: 'Dark editor theme' })
    expect(trigger.textContent).toContain('Nebula Aura Light')
    expect(trigger.textContent).not.toContain('Same as app theme')
  })
})
