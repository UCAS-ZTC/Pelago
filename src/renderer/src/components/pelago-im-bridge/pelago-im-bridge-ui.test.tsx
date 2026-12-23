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
  updateFeishu: vi.fn(),
  diagnoseChannel: vi.fn(),
  updateVoice: vi.fn(),
  openSettingsTarget: vi.fn(),
  openSettingsPage: vi.fn(),
  openAppHttpLinkFromAnchor: vi.fn((e: { preventDefault?: () => void }) => e.preventDefault?.())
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
vi.mock('@/lib/browser/navigation/app-http-link-open', () => ({
  openAppHttpLinkFromAnchor: (...args: unknown[]) => mocks.openAppHttpLinkFromAnchor(...(args as [{ preventDefault?: () => void }])),
  registerAppHttpLinkStateAccessor: vi.fn()
}))
vi.mock('@/store', () => ({
  useAppStore: {
    getState: () => ({
      openSettingsTarget: mocks.openSettingsTarget,
      openSettingsPage: mocks.openSettingsPage
    })
  }
}))
vi.mock('./pelago-im-bridge-client', () => ({
  fetchImBridgeSnapshot: (...args: unknown[]) => mocks.fetchSnapshot(...args),
  updateFeishuImChannel: (...args: unknown[]) => mocks.updateFeishu(...args),
  updateTelegramImChannel: vi.fn(),
  updateImBridgeVoice: (...args: unknown[]) => mocks.updateVoice(...args),
  diagnoseImBridgeChannel: (...args: unknown[]) => mocks.diagnoseChannel(...args),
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

  it('runs Feishu diagnostics showing missing scopes and renders Telegram command sync & voice readiness', async () => {
    const configured = {
      ...makeSnapshot(true),
      voice: { enabled: true },
      voiceReadiness: { configured: false, enabled: true, sourceKind: 'none' as const },
      statuses: {
        ...makeSnapshot(true).statuses,
        telegram: {
          ...makeSnapshot(true).statuses.telegram,
          commandSync: { syncedCount: 8, syncedAt: Date.now() }
        }
      }
    }
    mocks.fetchSnapshot.mockResolvedValue(configured)
    mocks.updateVoice.mockResolvedValue({
      ...configured,
      voice: { enabled: false },
      voiceReadiness: { configured: false, enabled: false, sourceKind: 'none' as const }
    })
    mocks.diagnoseChannel.mockResolvedValue({
      channel: 'feishu',
      checkedAt: Date.now(),
      ok: false,
      summary: 'Missing Feishu scopes: im:message',
      missingScopes: ['im:message'],
      consoleUrl: 'https://open.feishu.cn/app/cli_12345/auth',
      checks: [
        {
          id: 'bot_capability',
          status: 'fail',
          label: 'Bot capability & scope check',
          detail: 'Missing scope im:message',
          missingScopes: ['im:message']
        }
      ]
    })

    render(<PelagoImBridgePanel hostId="local" target={{ kind: 'local' }} />)
    expect(await screen.findByText(/8 commands synced/i)).toBeTruthy()
    expect(screen.getByText(/Speech engine not configured/i)).toBeTruthy()

    const diagButtons = screen.getAllByRole('button', { name: /Run diagnostics/i })
    fireEvent.click(diagButtons[0]!)
    await waitFor(() => expect(mocks.diagnoseChannel).toHaveBeenCalledWith('feishu', { kind: 'local' }))
    expect(await screen.findByText('im:message')).toBeTruthy()
    const consoleLink = screen.getByRole('link', { name: /Open Feishu Console permissions/i })
    expect(consoleLink).toBeTruthy()
    fireEvent.click(consoleLink)
    expect(mocks.openAppHttpLinkFromAnchor).toHaveBeenCalledTimes(1)

    const voiceSwitch = screen.getByRole('switch', { name: /Enable mobile voice commands/i })
    fireEvent.click(voiceSwitch)
    await waitFor(() =>
      expect(mocks.updateVoice).toHaveBeenCalledWith({ enabled: false }, { kind: 'local' })
    )
  })

  it('clears diagnostic reports on hostId switch and ignores late responses from previous host', async () => {
    const configured = {
      ...makeSnapshot(true),
      voice: { enabled: true },
      voiceReadiness: { configured: true, enabled: true, sourceKind: 'model-routing-center' as const, sourceLabel: 'Groq', model: 'whisper-large-v3-turbo' }
    }
    mocks.fetchSnapshot.mockResolvedValue(configured)
    let resolveDiag!: (v: unknown) => void
    mocks.diagnoseChannel.mockImplementation(
      () => new Promise((resolve) => { resolveDiag = resolve })
    )

    const { rerender } = render(<PelagoImBridgePanel hostId="local" target={{ kind: 'local' }} />)
    expect(await screen.findByText(/Groq · whisper-large-v3-turbo/i)).toBeTruthy()
    const diagButtons = screen.getAllByRole('button', { name: /Run diagnostics/i })
    fireEvent.click(diagButtons[0]!)
    await waitFor(() => expect(mocks.diagnoseChannel).toHaveBeenCalledTimes(1))

    rerender(<PelagoImBridgePanel hostId="runtime:host-b" target={{ kind: 'local' }} />)
    resolveDiag({
      channel: 'feishu',
      checkedAt: Date.now(),
      ok: false,
      summary: 'HOST-A-LEAKED-REPORT',
      checks: []
    })
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByText('HOST-A-LEAKED-REPORT')).toBeNull()
  })
})
