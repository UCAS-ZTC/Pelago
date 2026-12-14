// @vitest-environment happy-dom
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DropdownMenu } from '@/components/ui/dropdown-menu'
import { useAppStore } from '@/store/index'
import { AppRailAccountMenuContent } from './AppRailAccountMenuContent'

function setAccountMenuStoreState(options: {
  pelagoCloudCompatEnabled: boolean | undefined
  configured: boolean
}): void {
  useAppStore.setState((state) => ({
    settings:
      options.pelagoCloudCompatEnabled === undefined
        ? state.settings
          ? { ...state.settings, pelagoCloudCompatEnabled: undefined }
          : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial test settings stub.
            ({} as unknown as typeof state.settings)
        : state.settings
          ? { ...state.settings, pelagoCloudCompatEnabled: options.pelagoCloudCompatEnabled }
          : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial test settings stub.
            ({
              pelagoCloudCompatEnabled: options.pelagoCloudCompatEnabled
            } as unknown as typeof state.settings),
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal auth status stub for menu gate test.
    orcaProfileAuthStatus: {
      activeProfileId: 'local-default',
      configured: options.configured,
      state: options.configured ? 'disconnected' : 'unconfigured',
      persistence: 'none'
    } as unknown as typeof state.orcaProfileAuthStatus,
    orcaProfileSignInProgress: null
  }))
}

function renderMenuContent(): void {
  const triggerRef = React.createRef<HTMLButtonElement>()
  const viewAtOpenRef = { current: null }
  render(
    <DropdownMenu open>
      <AppRailAccountMenuContent
        account={null}
        help={{
          items: null,
          handleMenuOpenChange: vi.fn(),
          dialog: null
        }}
        milestones={null}
        settingsActive={false}
        settingsLabel="Settings"
        onOpenSettings={vi.fn()}
        onRequestSignOut={vi.fn()}
        triggerRef={triggerRef}
        viewAtOpenRef={viewAtOpenRef}
      />
    </DropdownMenu>
  )
}

beforeEach(() => {
  setAccountMenuStoreState({ pelagoCloudCompatEnabled: false, configured: true })
})

afterEach(() => {
  cleanup()
  setAccountMenuStoreState({ pelagoCloudCompatEnabled: false, configured: false })
})

describe('AppRailAccountMenuContent cloud compat gate', () => {
  it('hides Sign in when pelagoCloudCompatEnabled is false even if auth is configured', () => {
    setAccountMenuStoreState({ pelagoCloudCompatEnabled: false, configured: true })
    renderMenuContent()

    expect(screen.queryByRole('menuitem', { name: /Sign in/i })).toBeNull()
    expect(screen.getByRole('menuitem', { name: /Settings/i })).toBeTruthy()
  })

  it('hides Sign in when pelagoCloudCompatEnabled is unset even if auth is configured', () => {
    setAccountMenuStoreState({ pelagoCloudCompatEnabled: undefined, configured: true })
    renderMenuContent()

    expect(screen.queryByRole('menuitem', { name: /Sign in/i })).toBeNull()
  })

  it('shows Sign in only when pelagoCloudCompatEnabled is true and auth is configured', () => {
    setAccountMenuStoreState({ pelagoCloudCompatEnabled: true, configured: true })
    renderMenuContent()

    expect(screen.getByRole('menuitem', { name: /Sign in/i })).toBeTruthy()
  })

  it('keeps Sign in hidden when pelagoCloudCompatEnabled is true but auth is unconfigured', () => {
    setAccountMenuStoreState({ pelagoCloudCompatEnabled: true, configured: false })
    renderMenuContent()

    expect(screen.queryByRole('menuitem', { name: /Sign in/i })).toBeNull()
  })
})
