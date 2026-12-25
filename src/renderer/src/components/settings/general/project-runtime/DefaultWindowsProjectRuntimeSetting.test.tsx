// @vitest-environment happy-dom
// Regression tests for R3-09: visible disabled WSL segmented-control button shows Radix Tooltip + native title.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import { DefaultWindowsProjectRuntimeSetting } from './DefaultWindowsProjectRuntimeSetting'

describe('R3-09 DefaultWindowsProjectRuntimeSetting disabled WSL tooltip', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('zh')
  })

  afterEach(async () => {
    cleanup()
    await i18n.changeLanguage('en')
  })

  it('exposes native title wrapper and Radix hover tooltip on disabled WSL button when WSL is unavailable', async () => {
    const updateSettings = vi.fn()
    render(
      <DefaultWindowsProjectRuntimeSetting
        settings={{ localWindowsRuntimeDefault: { kind: 'windows-host' } }}
        updateSettings={updateSettings}
        wslSupportedPlatform
        wslAvailable={false}
        wslDistros={[]}
        wslCapabilitiesLoading={false}
      />
    )

    const wslBtn = screen.getByRole('radio', { name: 'WSL' })
    expect(wslBtn.getAttribute('aria-disabled')).toBe('true')
    const expectedTooltip = '当前主机未检测到可用的 WSL 发行版。'
    expect(wslBtn.getAttribute('title')).toBe(expectedTooltip)
    expect(wslBtn.parentElement?.getAttribute('title')).toBe(expectedTooltip)

    // Clicking disabled WSL must not switch runtime.
    fireEvent.click(wslBtn)
    expect(updateSettings).not.toHaveBeenCalled()

    // Hovering triggers Radix TooltipContent.
    fireEvent.pointerMove(wslBtn.parentElement!)
    fireEvent.mouseEnter(wslBtn.parentElement!)
    fireEvent.focus(wslBtn.parentElement!)
    await waitFor(() => {
      const tooltips = screen.getAllByText(expectedTooltip)
      expect(tooltips.length).toBeGreaterThan(0)
    })
  })

  it('keeps WSL button enabled without unavailable title when a WSL distro is available', () => {
    const updateSettings = vi.fn()
    render(
      <DefaultWindowsProjectRuntimeSetting
        settings={{ localWindowsRuntimeDefault: { kind: 'windows-host' } }}
        updateSettings={updateSettings}
        wslSupportedPlatform
        wslAvailable
        wslDistros={['Ubuntu']}
        wslCapabilitiesLoading={false}
      />
    )

    const wslBtn = screen.getByRole('radio', { name: 'WSL' })
    expect(wslBtn.getAttribute('aria-disabled')).not.toBe('true')
    expect(wslBtn.getAttribute('title')).toBeNull()

    fireEvent.click(wslBtn)
    expect(updateSettings).toHaveBeenCalledWith({
      localWindowsRuntimeDefault: { kind: 'wsl', distro: 'Ubuntu' }
    })
  })
})
