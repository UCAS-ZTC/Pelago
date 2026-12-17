// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../../../../../shared/settings/global-settings-types'
import { AppearanceThemeControl } from './AppearanceThemeControl'

vi.mock('@/app-shell/platform/web-client-location', () => ({
  isWebClientLocation: () => false
}))

function stubSettings(overrides: Partial<GlobalSettings>): GlobalSettings {
  return {
    theme: 'dark',
    pelagoCloudCompatEnabled: false,
    pluginSystemEnabled: false,
    ...overrides
  } as unknown as GlobalSettings
}

afterEach(() => {
  cleanup()
})

describe('AppearanceThemeControl plugin catalog gate (P1-39b)', () => {
  it('hides Browse themes in standalone mode or when plugin system is disabled', () => {
    const { rerender } = render(
      <AppearanceThemeControl
        label="Theme"
        settings={stubSettings({ pelagoCloudCompatEnabled: false, pluginSystemEnabled: false })}
        updateSettings={vi.fn()}
        applyTheme={vi.fn()}
      />
    )
    expect(screen.queryByRole('button', { name: /Browse themes/i })).toBeNull()

    rerender(
      <AppearanceThemeControl
        label="Theme"
        settings={stubSettings({ pelagoCloudCompatEnabled: true, pluginSystemEnabled: false })}
        updateSettings={vi.fn()}
        applyTheme={vi.fn()}
      />
    )
    expect(screen.queryByRole('button', { name: /Browse themes/i })).toBeNull()

    rerender(
      <AppearanceThemeControl
        label="Theme"
        settings={stubSettings({ pelagoCloudCompatEnabled: false, pluginSystemEnabled: true })}
        updateSettings={vi.fn()}
        applyTheme={vi.fn()}
      />
    )
    expect(screen.queryByRole('button', { name: /Browse themes/i })).toBeNull()
  })

  it('shows Browse themes only when both pelagoCloudCompatEnabled and pluginSystemEnabled are true', () => {
    render(
      <AppearanceThemeControl
        label="Theme"
        settings={stubSettings({ pelagoCloudCompatEnabled: true, pluginSystemEnabled: true })}
        updateSettings={vi.fn()}
        applyTheme={vi.fn()}
      />
    )
    expect(screen.getByRole('button', { name: /Browse themes/i })).toBeTruthy()
  })
})
