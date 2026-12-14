// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import type * as AppHttpLinkOpenModule from '@/lib/browser/navigation/app-http-link-open'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { useAppStore } from '@/store'
import { AppearanceLanguageSetting } from './AppearanceLanguageSetting'
import { AppearanceInterfaceSection } from './AppearanceInterfaceSection'

vi.mock('@/lib/browser/navigation/app-http-link-open', async (importOriginal) => {
  const actual = await importOriginal<typeof AppHttpLinkOpenModule>()
  return {
    ...actual,
    openAppHttpLink: vi.fn()
  }
})

const mockOpenAppHttpLink = vi.mocked(openAppHttpLink)
const initialStoreState = useAppStore.getState()

beforeEach(() => {
  mockOpenAppHttpLink.mockReset()
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStoreState, true)
})

describe('AppearanceLanguageSetting', () => {
  it('replaces More languages dead-end with GitHub localization link when cloud compat is off', async () => {
    useAppStore.setState({
      settings: { ...getDefaultSettings('/Users/test'), pelagoCloudCompatEnabled: false }
    })

    render(<AppearanceLanguageSetting uiLanguage="system" forceVisible />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Language' }))

    expect(screen.queryByText('More languages…')).toBeNull()
    const localizationAction = await screen.findByText('Localization guide on GitHub…')
    fireEvent.click(localizationAction)

    expect(mockOpenAppHttpLink).toHaveBeenCalledWith(
      'https://github.com/UCAS-ZTC/Pelago#localization',
      { destination: 'system' }
    )
  })

  it('shows More languages action when pelagoCloudCompatEnabled is true', async () => {
    useAppStore.setState({
      settings: { ...getDefaultSettings('/Users/test'), pelagoCloudCompatEnabled: true }
    })

    render(<AppearanceLanguageSetting uiLanguage="system" forceVisible />)
    fireEvent.click(screen.getByRole('combobox', { name: 'Language' }))

    expect(await screen.findByText('More languages…')).toBeTruthy()
    expect(screen.queryByText('Localization guide on GitHub…')).toBeNull()
  })
})

describe('AppearanceInterfaceSection', () => {
  it('does not render the removed Titlebar app name toggle', () => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        ui: {
          getZoomLevel: () => 0,
          onTerminalZoom: () => () => {},
          set: vi.fn()
        }
      }
    })
    const settings = getDefaultSettings('/Users/test')
    useAppStore.setState({ settings, settingsSearchQuery: '' })

    render(
      <AppearanceInterfaceSection
        settings={settings}
        updateSettings={() => {}}
        applyTheme={() => {}}
        fontSuggestions={[]}
        isDesktopMac={false}
        isDesktopWindows={true}
      />
    )

    expect(screen.queryByText('Titlebar app name')).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Titlebar app name' })).toBeNull()
    expect(screen.getByRole('button', { name: /advanced|more/i })).toBeTruthy()
  })
})
