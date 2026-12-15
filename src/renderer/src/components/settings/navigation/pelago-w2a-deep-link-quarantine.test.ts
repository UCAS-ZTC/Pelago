// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { useAppStore } from '@/store/index'
import { usePluginPreviewRequestStore } from '@/store/plugins/navigation/plugin-preview-request'

const mocks = vi.hoisted(() => ({
  toastInfo: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  openAccessRequestLink: vi.fn(),
  redeemConnectorLink: vi.fn(),
  openBotShareLink: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    info: mocks.toastInfo,
    error: mocks.toastError,
    success: mocks.toastSuccess,
    warning: mocks.toastWarning,
    message: vi.fn()
  }
}))

vi.mock('@/lib/bot-access-requests', () => ({
  watchAccessRequests: () => () => {}
}))

vi.mock('@/lib/bot-link-open', () => ({
  openAccessRequestLink: mocks.openAccessRequestLink,
  openBotLinkHome: vi.fn(),
  openBotLinkItem: vi.fn()
}))

vi.mock('@/lib/connector-connect-state', () => ({
  redeemConnectorLink: mocks.redeemConnectorLink
}))

vi.mock('@/components/bots/sharing/bot-share-receive-open', () => ({
  openBotShareLink: mocks.openBotShareLink
}))

import { registerBotDeepLinkIpcBridge } from '@/hooks/ipc-events/bot-deep-link-ipc-bridge'
import { registerSettingsAndSidebarIpcBridge } from '@/hooks/app-commands/settings-sidebar-ipc-bridge'

const initialStoreState = useAppStore.getState()

beforeEach(() => {
  vi.clearAllMocks()
  useAppStore.setState(initialStoreState, true)
  useAppStore.setState({
    workspaceSessionReady: true,
    settings: {
      ...getDefaultSettings('/tmp/pelago-deeplink-test'),
      pelagoCloudCompatEnabled: false
    }
  })
  usePluginPreviewRequestStore.setState({
    request: null,
    link: null,
    catalogToAdd: null,
    browseKind: null
  })
})

afterEach(() => {
  useAppStore.setState(initialStoreState, true)
})

describe('W2-A [二.9] Deep-link cloud quarantine in renderer IPC bridges', () => {
  it('blocks connector-link, access-request, and bot-share when Cloud Compat is off and shows explanatory toasts', async () => {
    const queue = [
      { kind: 'connector-link' as const, source: 'github' as const, token: 'test-gh-link' },
      { kind: 'connector-link' as const, source: 'linear' as const, token: 'test-lin-link' },
      { kind: 'access-request' as const, token: 'test-req-link' },
      { kind: 'bot-share' as const, shareId: 'share-123' },
      null
    ]
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        ui: {
          consumePendingBotLink: vi.fn(async () => queue.shift() ?? null),
          onBotLinkPending: vi.fn(() => () => {})
        }
      }
    })

    const unsubs: (() => void)[] = []
    registerBotDeepLinkIpcBridge(unsubs)
    await vi.waitFor(() => {
      expect(mocks.toastInfo).toHaveBeenCalledTimes(4)
    })

    expect(mocks.redeemConnectorLink).not.toHaveBeenCalled()
    expect(mocks.openAccessRequestLink).not.toHaveBeenCalled()
    expect(mocks.openBotShareLink).not.toHaveBeenCalled()
    for (const unsub of unsubs) {
      unsub()
    }
  })

  it('blocks pelago://plugins/... deep links before openPluginInstallLink when Cloud Compat is off', async () => {
    const livePluginListeners: ((link: string) => void)[] = []
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        ui: {
          onOpenSettings: vi.fn(() => () => {}),
          onOpenSkillShare: vi.fn(() => () => {}),
          consumePendingOpenSettings: vi.fn(async () => false),
          consumePendingSkillShare: vi.fn(async () => null),
          onOpenPluginInstallLink: vi.fn((cb: (link: string) => void) => {
            livePluginListeners.push(cb)
            return () => {}
          }),
          consumePendingPluginInstallLink: vi.fn(
            async () => 'pelago://plugins/demo/sample-plugin'
          ),
          onOpenSetupGuide: vi.fn(() => () => {}),
          onOpenFeatureTour: vi.fn(() => () => {}),
          onStateChanged: vi.fn(() => () => {}),
          onToggleLeftSidebar: vi.fn(() => () => {}),
          onToggleRightSidebar: vi.fn(() => () => {}),
          onToggleWorktreePalette: vi.fn(() => () => {}),
          onToggleFloatingTerminal: vi.fn(() => () => {})
        },
        mobile: {
          onUnpairedDeviceAuthFailed: vi.fn(() => () => {}),
          onDesktopPairingNotification: vi.fn(() => () => {})
        },
        settings: {
          onChanged: vi.fn(() => () => {})
        },
        keybindings: {
          onChanged: vi.fn(() => () => {})
        }
      }
    })

    const unsubs: (() => void)[] = []
    registerSettingsAndSidebarIpcBridge(unsubs)
    await vi.waitFor(() => {
      expect(mocks.toastInfo).toHaveBeenCalledTimes(1)
    })

    for (const listener of livePluginListeners) {
      listener('pelago://plugins/demo/second-plugin')
    }
    expect(mocks.toastInfo).toHaveBeenCalledTimes(2)
    expect(usePluginPreviewRequestStore.getState().link).toBeNull()
    expect(useAppStore.getState().activeView).not.toBe('settings')

    for (const unsub of unsubs) {
      unsub()
    }
  })
})
