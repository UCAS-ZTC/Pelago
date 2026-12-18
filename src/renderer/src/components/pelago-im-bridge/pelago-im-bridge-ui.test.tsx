// @vitest-environment happy-dom
// Regression tests for P2 D-15: IM Channels time input width and honest missing-credentials warnings.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ImBridgeSnapshot } from '../../../../shared/im-bridge/im-bridge-schemas'

const mocks = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  toastError: vi.fn(),
  fetchSnapshot: vi.fn(),
  updateFeishu: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: {
    success: (...args: unknown[]) => mocks.toastSuccess(...args),
    warning: (...args: unknown[]) => mocks.toastWarning(...args),
    error: (...args: unknown[]) => mocks.toastError(...args)
  }
}))
vi.mock('@/lib/bot-catalog', () => ({
  useHostBots: () => []
}))
vi.mock('@/lib/bots-changed-window-event', () => ({
  onBotsChanged: () => () => {}
}))
vi.mock('./pelago-im-bridge-client', () => ({
  fetchImBridgeSnapshot: (...args: unknown[]) => mocks.fetchSnapshot(...args),
  updateFeishuImChannel: (...args: unknown[]) => mocks.updateFeishu(...args),
  updateTelegramImChannel: vi.fn(),
  startImPairing: vi.fn(),
  revokeImPairing: vi.fn(),
  sendImTestMessage: vi.fn(),
  sendImBriefingNow: vi.fn(),
  reconnectImBridge: vi.fn()
}))

import { PelagoImBridgePanel } from './PelagoImBridgePanel'
import { PelagoImFeishuCard } from './PelagoImFeishuCard'
import { PelagoImPushToggles } from './PelagoImPushToggles'
import { PelagoImTelegramCard } from './PelagoImTelegramCard'

function makeSnapshot(configured = false): ImBridgeSnapshot {
  const pushSubscriptions = {
    governanceApprovals: true,
    inlineToolApprovals: true,
    failFastAlerts: true,
    delegationReports: true,
    briefingDigests: true
  }
  return {
    vaultProtected: true,
    feishu: {
      enabled: false,
      domain: 'feishu',
      appId: configured ? 'cli_12345' : '',
      hasSecret: configured,
      allowPrivateNetwork: false,
      useSystemProxy: true,
      briefingTime: '09:00',
      pushSubscriptions
    },
    telegram: {
      enabled: false,
      hasSecret: configured,
      useSystemProxy: true,
      allowPrivateNetwork: false,
      briefingTime: '09:00',
      pushSubscriptions
    },
    statuses: {
      feishu: {
        channel: 'feishu',
        enabled: false,
        configured,
        state: configured ? 'disconnected' : 'unconfigured',
        pairedOwner: null,
        activePairing: null
      },
      telegram: {
        channel: 'telegram',
        enabled: false,
        configured,
        state: configured ? 'disconnected' : 'unconfigured',
        pairedOwner: null,
        activePairing: null
      }
    }
  } as ImBridgeSnapshot
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Pelago IM Channels polish (P2 D-15)', () => {
  it('widens the morning briefing time input so 09:00 AM is not clipped by the clock icon', () => {
    const { container } = render(
      <PelagoImPushToggles
        subscriptions={makeSnapshot().feishu.pushSubscriptions}
        briefingTime="09:00"
        disabled={false}
        onToggle={vi.fn()}
        onBriefingTimeChange={vi.fn()}
      />
    )
    const timeInput = container.querySelector('input[type="time"]')
    expect(timeInput).not.toBeNull()
    expect(timeInput?.className).toContain('min-w-36')
  })

  it('shows honest warning notice and warning toast when saving Feishu or Telegram with empty credentials', () => {
    const onUpdateFeishu = vi.fn(async () => true)
    const rFeishu = render(
      <PelagoImFeishuCard
        snapshot={makeSnapshot(false)}
        bots={[]}
        activePairing={null}
        busy={false}
        onUpdate={onUpdateFeishu}
        onStartPairing={vi.fn()}
        onRevokePairing={vi.fn()}
        onTestSend={vi.fn()}
        onSendBriefingNow={vi.fn()}
        onReconnect={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Save settings/i }))
    expect(onUpdateFeishu).not.toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toContain('App ID and App Secret')
    expect(mocks.toastWarning).toHaveBeenCalledTimes(1)
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    rFeishu.unmount()

    mocks.toastWarning.mockClear()
    const onUpdateTelegram = vi.fn(async () => true)
    render(
      <PelagoImTelegramCard
        snapshot={makeSnapshot(false)}
        bots={[]}
        activePairing={null}
        busy={false}
        onUpdate={onUpdateTelegram}
        onStartPairing={vi.fn()}
        onRevokePairing={vi.fn()}
        onTestSend={vi.fn()}
        onSendBriefingNow={vi.fn()}
        onReconnect={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /Save settings/i }))
    expect(onUpdateTelegram).not.toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toContain('Bot Token')
    expect(mocks.toastWarning).toHaveBeenCalledTimes(1)
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it('warns instead of showing green success toast when saving non-credential Feishu fields while unconfigured', async () => {
    const unconfigured = makeSnapshot(false)
    mocks.fetchSnapshot.mockResolvedValue(unconfigured)
    mocks.updateFeishu.mockResolvedValue(unconfigured)

    render(<PelagoImBridgePanel hostId="local" target={{ kind: 'local' }} />)
    const appIdInput = await screen.findByPlaceholderText('cli_xxxxxxxxxxxxxxxx')
    // Enter App ID only (still missing App Secret -> dirty, but credentials incomplete).
    fireEvent.change(appIdInput, { target: { value: 'cli_partial_only' } })
    const saveButtons = screen.getAllByRole('button', { name: /Save settings/i })
    fireEvent.click(saveButtons[0]!)

    await waitFor(() => expect(mocks.updateFeishu).toHaveBeenCalledTimes(1))
    expect(mocks.toastWarning).toHaveBeenCalledWith(
      expect.stringContaining('credentials are still missing')
    )
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })
})
