// @vitest-environment happy-dom
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { MobileSettingsPane } from '../settings/mobile/MobileSettingsPane'
import type { StepIndex } from './MobileHero'
import { getInstallCopy } from './mobile-platform-copy'
import { MobilePageContent } from './MobilePageContent'
import { useMobileInstallQr } from './use-mobile-install-qr'
import { useMobilePagePairedDevices } from './use-mobile-page-paired-devices'

vi.mock('../settings/mobile/MobilePane', () => ({
  MobilePane: () => <div data-testid="mobile-pane-stub">LAN Pairing Pane</div>
}))
vi.mock('./MobileHeroPairingStep', () => ({
  MobileHeroPairingStep: () => (
    <div data-testid="lan-pairing-step">
      Open Orca Mobile, tap Pair Desktop, and scan orca://pair?code=123
    </div>
  )
}))
vi.mock('./MobilePageToolbar', () => ({
  MobilePageToolbar: () => null
}))
vi.mock('./paired-mobile-devices', () => ({
  getPairedMobileDevicesSnapshot: () => [],
  replacePairedMobileDevices: vi.fn(),
  usePairedMobileDevices: () => ({ devices: [], refresh: vi.fn(async () => []) })
}))
vi.mock('./pairing/mobile-pairing-device-polling', () => ({
  useMobilePairingDevicePolling: vi.fn()
}))
vi.mock('@/components/pelago-im-bridge/pelago-im-bridge-client', () => ({
  fetchImBridgeSnapshot: vi.fn(async () => null)
}))

function setCloudCompat(enabled: boolean): void {
  useAppStore.setState((state) => ({
    settings: state.settings
      ? { ...state.settings, pelagoCloudCompatEnabled: enabled }
      : // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial test settings stub.
        ({ pelagoCloudCompatEnabled: enabled } as unknown as typeof state.settings)
  }))
}

function makeMobilePageProps(
  overrides: Partial<React.ComponentProps<typeof MobilePageContent>> = {}
): React.ComponentProps<typeof MobilePageContent> {
  return {
    closeMobilePage: vi.fn(),
    copyInstallUrl: vi.fn(),
    copyPairingCode: vi.fn(),
    devices: [],
    enterFlow: vi.fn(),
    generatePairing: vi.fn(),
    canGeneratePairing: true,
    handleAddressChange: vi.fn(),
    customAddresses: [],
    selectedAddressIsCustom: false,
    onCustomAddressSelect: vi.fn(),
    onCustomAddressRemove: vi.fn(),
    beforeCustomAddressChange: vi.fn(async () => true),
    handleBack: vi.fn(),
    handleContinue: vi.fn(),
    installQrUrl: null,
    loadNetworkInterfaces: vi.fn(),
    networkInterfaces: [],
    openAndroidInstallGuide: vi.fn(),
    openInstallUrl: vi.fn(),
    pairAnotherDevice: vi.fn(),
    pairLoading: false,
    connectionMode: 'local-only',
    handleConnectionModeChange: vi.fn(),
    pairQrDataUrl: null,
    pairQrSize: null,
    pairingUrl: 'orca://pair?code=DEADTRAP',
    pairingQrError: false,
    relayMintFailure: null,
    onUseLan: vi.fn(),
    onRetryRelay: vi.fn(),
    onCopyRelayDiagnostics: vi.fn(),
    platform: 'ios',
    refreshingNetworkInterfaces: false,
    revokeDevice: vi.fn(),
    revokingDeviceIds: [],
    selectedAddress: undefined,
    setPlatform: vi.fn(),
    showMobileButton: false,
    showPairedDevices: vi.fn(),
    stage: 'intro',
    stepIdx: 0,
    toggleMobileSidebarButton: vi.fn(),
    ...overrides
  }
}

beforeEach(() => {
  setCloudCompat(false)
})

afterEach(() => {
  cleanup()
  setCloudCompat(false)
})

describe('Mobile standalone surfaces (no dead orca://pair QR trap or fake App Store links)', () => {
  it('never returns fake Orca App Store URL or Download APK CTA when cloudCompatEnabled is false', () => {
    const ios = getInstallCopy('ios')
    const android = getInstallCopy('android')
    expect(ios.url).not.toContain('apps.apple.com')
    expect(ios.ctaLabel).not.toMatch(/App Store/i)
    expect(android.ctaLabel).not.toMatch(/Download APK/i)
  })

  it('centers Feishu/Telegram IM Bridge with quick commands and calm Cloud Compat notice in standalone mode', () => {
    render(
      <TooltipProvider>
        <MobilePageContent {...makeMobilePageProps({ stage: 'intro', stepIdx: 0 })} />
      </TooltipProvider>
    )

    expect(screen.getByText(/Control Pelago from your phone/i)).toBeTruthy()
    expect(
      screen.getAllByRole('button', { name: /Configure Feishu \/ Telegram IM Channels/i }).length
    ).toBeGreaterThan(0)
    expect(screen.getByText('/briefing')).toBeTruthy()
    expect(screen.getByText('/approvals')).toBeTruthy()
    expect(screen.getByText('/to')).toBeTruthy()
    expect(screen.getByText('/status')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Open Settings → Advanced/i })).toBeTruthy()

    // Dead native-app QR pairing CTA must never appear in standalone mode.
    expect(screen.queryByRole('button', { name: /Pair LAN \/ Tailscale device/i })).toBeNull()
    expect(screen.queryByTestId('lan-pairing-step')).toBeNull()
    expect(screen.queryByText(/Open Orca Mobile/i)).toBeNull()
    expect(document.body.textContent).not.toContain('orca://pair')
    expect(document.body.textContent).not.toContain('apps.apple.com')
  })

  it('never enters the orca://pair / Open Orca Mobile QR screen in standalone mode even when stage=flow stepIdx=1', () => {
    render(
      <TooltipProvider>
        <MobilePageContent {...makeMobilePageProps({ stage: 'flow', stepIdx: 1 })} />
      </TooltipProvider>
    )

    expect(screen.queryByTestId('lan-pairing-step')).toBeNull()
    expect(screen.queryByText(/Open Orca Mobile/i)).toBeNull()
    expect(document.body.textContent).not.toContain('orca://pair')
    expect(screen.getByText(/Control Pelago from your phone/i)).toBeTruthy()
  })

  it('hides dead native QR MobilePane in standalone MobileSettingsPane and links to IM Channels + Share this Pelago server', () => {
    render(
      <TooltipProvider>
        <MobileSettingsPane />
      </TooltipProvider>
    )

    expect(screen.queryByTestId('mobile-pane-stub')).toBeNull()
    expect(screen.getByRole('button', { name: /Configure IM Channels/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Share this Pelago server/i })).toBeTruthy()
    expect(screen.queryByText(/Show Orca Mobile button/i)).toBeNull()
    expect(screen.queryByText(/App Store/i)).toBeNull()
    expect(screen.queryByText(/Android APK/i)).toBeNull()
  })

  it('shows honest upstream Orca compatibility links without fake Pelago APK URL when cloudCompatEnabled is true', () => {
    setCloudCompat(true)
    const ios = getInstallCopy('ios', undefined, true)
    const android = getInstallCopy('android', undefined, true)
    expect(ios.ctaLabel).toMatch(/Upstream Orca iOS/i)
    expect(android.ctaLabel).toMatch(/Upstream Orca Android/i)
    expect(android.url).not.toContain('github.com/UCAS-ZTC/Pelago/releases')

    render(
      <TooltipProvider>
        <MobileSettingsPane />
      </TooltipProvider>
    )

    expect(screen.getByTestId('mobile-pane-stub')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Upstream Orca iOS/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Upstream Orca Android/i })).toBeTruthy()
    expect(screen.queryByText(/Android APK/i)).toBeNull()
  })

  it('returns directly to stage=intro, stepIdx=0 on Back in standalone mode and skips install QR generation', async () => {
    function StandaloneBackProbe(): React.JSX.Element {
      const [stepIdx, setStepIdx] = useState<StepIndex>(0)
      const flow = useMobilePagePairedDevices({ stepIdx, setStepIdx })
      const qr = useMobileInstallQr(flow.stage, 'ios')
      return (
        <div>
          <span data-testid="state">{`${flow.stage ?? 'null'}:${stepIdx}:${qr ?? 'no-qr'}`}</span>
          <button type="button" onClick={flow.pairAnotherDevice}>
            Pair
          </button>
          <button type="button" onClick={flow.handleBack}>
            Back
          </button>
        </div>
      )
    }

    render(<StandaloneBackProbe />)
    await waitFor(() => {
      expect(screen.getByTestId('state').textContent).toBe('intro:0:no-qr')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Pair' }))
    expect(screen.getByTestId('state').textContent).toBe('flow:1:no-qr')

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByTestId('state').textContent).toBe('intro:0:no-qr')
  })
})
