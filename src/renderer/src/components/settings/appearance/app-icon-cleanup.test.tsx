// @vitest-environment happy-dom

import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { TooltipProvider } from '../../ui/tooltip'
import { useAppStore } from '../../../store/index'
import { APP_ICON_URLS, getBuiltInAppIconUrl, VISIBLE_BUILT_IN_APP_ICON_IDS } from './app-icon-urls'
import { getAppIconEntries } from './appearance-app-icon-search'
import { AppIconSelector } from './AppIconSelector'
import { AppearancePane } from './AppearancePane'

const platformMock = vi.hoisted(() => ({
  platform: 'win32' as 'win32' | 'darwin' | 'linux'
}))

vi.mock('@/app-shell/platform/renderer-app-platform', () => ({
  getRendererAppPlatform: () => platformMock.platform
}))

const readCustomPreview = vi.fn<() => Promise<string | null>>()
const initialStoreState = useAppStore.getState()

beforeEach(() => {
  platformMock.platform = 'win32'
  readCustomPreview.mockReset().mockResolvedValue(null)
  Object.defineProperty(window, 'api', {
    configurable: true,
    writable: true,
    value: {
      appIcon: {
        readCustomPreview,
        importCustom: vi.fn(),
        removeCustom: vi.fn()
      },
      ui: {
        getZoomLevel: () => 0,
        onTerminalZoom: () => () => {},
        set: vi.fn()
      },
      settings: {
        get: vi.fn(),
        set: vi.fn()
      }
    }
  })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStoreState, true)
})

describe('App icon picker whale removal', () => {
  it('exposes only Pelago Classic as a built-in option and resolves legacy whale IDs to Classic', () => {
    expect(VISIBLE_BUILT_IN_APP_ICON_IDS).toEqual(['classic'])
    expect(APP_ICON_URLS.watercolor).toBe(APP_ICON_URLS.classic)
    expect(APP_ICON_URLS.blue).toBe(APP_ICON_URLS.classic)
    expect(getBuiltInAppIconUrl('watercolor')).toBe(APP_ICON_URLS.classic)
    expect(getBuiltInAppIconUrl('blue')).toBe(APP_ICON_URLS.classic)
    expect(String(APP_ICON_URLS.classic)).not.toContain('orca-watercolor')
    expect(String(APP_ICON_URLS.classic)).not.toContain('orca-blue')
  })

  it('handles legacy watercolor/blue values cleanly without cycle arrows until a custom icon exists', async () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <TooltipProvider>
        <AppIconSelector value="watercolor" onChange={onChange} />
      </TooltipProvider>
    )

    await waitFor(() => expect(readCustomPreview).toHaveBeenCalledTimes(1))
    const img = screen.getByAltText('Selected app icon') as HTMLImageElement
    expect(img.getAttribute('src')).toBe(APP_ICON_URLS.classic)
    expect(screen.queryByRole('button', { name: 'Previous icon' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Next icon' })).toBeNull()

    readCustomPreview.mockResolvedValueOnce('data:image/png;base64,AAAA')
    rerender(
      <TooltipProvider>
        <AppIconSelector value="blue" onChange={onChange} />
      </TooltipProvider>
    )
    expect(screen.getByAltText('Selected app icon').getAttribute('src')).toBe(APP_ICON_URLS.classic)
  })

  it('shows Windows taskbar copy on win32 and Dock copy on darwin in AppearancePane', () => {
    const settings = { ...getDefaultSettings('/Users/test'), appIcon: 'blue' as const }
    useAppStore.setState({ settings, settingsSearchQuery: 'app icon' })

    const baseProps = {
      settings,
      updateSettings: vi.fn(),
      applyTheme: vi.fn(),
      fontSuggestions: [],
      terminalFontSuggestions: [],
      systemPrefersDark: false,
      terminalConfigImport: {
        importing: false,
        importConfig: vi.fn()
      } as never,
      warpThemes: {
        importing: false,
        importThemes: vi.fn(),
        importYamlThemes: vi.fn()
      } as never
    }

    const { unmount } = render(
      <TooltipProvider>
        <AppearancePane {...baseProps} />
      </TooltipProvider>
    )
    expect(
      screen.getByText('Choose the app icon shown in the taskbar and window switcher.')
    ).toBeTruthy()
    expect(
      screen.queryByText('Choose the app icon shown in the Dock and window switcher.')
    ).toBeNull()

    unmount()
    platformMock.platform = 'darwin'
    render(
      <TooltipProvider>
        <AppearancePane {...baseProps} />
      </TooltipProvider>
    )
    expect(
      screen.getByText('Choose the app icon shown in the Dock and window switcher.')
    ).toBeTruthy()
  })

  it('caches app icon search entries per platform so taskbar vs Dock copy never freezes stale', () => {
    platformMock.platform = 'win32'
    const winEntries = getAppIconEntries()
    expect(winEntries[0]?.description).toContain('taskbar')
    expect(winEntries[0]?.keywords).toContain('taskbar')

    platformMock.platform = 'darwin'
    const macEntries = getAppIconEntries()
    expect(macEntries[0]?.description).toContain('Dock')
    expect(macEntries[0]?.keywords).toContain('dock')
  })
})
