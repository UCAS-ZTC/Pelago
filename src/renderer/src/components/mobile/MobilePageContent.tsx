import { Suspense } from 'react'
import {
  ArrowRight,
  BellRing,
  KeyRound,
  MessageSquare,
  Radio,
  ShieldCheck,
  Smartphone,
  Wifi
} from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { usePelagoTopBarMounted } from '@/pelago-shell/pelago-topbar-context'
import { useAppStore } from '@/store/index'
import type { PairingNetworkInterface } from '../../../../shared/remote-runtime/pairing/pairing-address-auto-selection'
import { HeroFlow, type Platform, type StepIndex } from './MobileHero'
import { HeroIntro } from './MobileHeroIntro'
import { HeroPaired } from './MobileHeroPairedDevices'
import type { PairedMobileDevice } from './paired-mobile-devices'
import { getInstallCopy } from './mobile-platform-copy'
import type { MobilePageStage } from './mobile-page-stage'
import { MobilePageToolbar } from './MobilePageToolbar'
import type { MobilePairingConnectionMode } from '../../../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'
import type { MobileRelayMintFailure } from '../../../../shared/remote-runtime/relay/mobile-relay-mint-failure'

const PhoneCarousel = lazy(() =>
  import('./PhoneCarousel').then((module) => ({ default: module.PhoneCarousel }))
)

type MobilePageContentProps = {
  closeMobilePage: () => void
  copyInstallUrl: () => void
  copyPairingCode: () => void
  devices: readonly PairedMobileDevice[]
  enterFlow: () => void
  generatePairing: (rotate: boolean) => void
  canGeneratePairing: boolean
  handleAddressChange: (address: string) => void
  customAddresses: readonly string[]
  selectedAddressIsCustom: boolean
  onCustomAddressSelect: (address: string) => void
  onCustomAddressRemove: (address: string) => void
  beforeCustomAddressChange: (address: string) => Promise<boolean>
  handleBack: () => void
  handleContinue: () => void
  installQrUrl: string | null
  loadNetworkInterfaces: () => void
  networkInterfaces: PairingNetworkInterface[]
  openAndroidInstallGuide: () => void
  openInstallUrl: () => void
  pairAnotherDevice: () => void
  pairLoading: boolean
  connectionMode: MobilePairingConnectionMode
  handleConnectionModeChange: (mode: MobilePairingConnectionMode) => void
  pairQrDataUrl: string | null
  pairQrSize: number | null
  pairingUrl: string | null
  pairingQrError: boolean
  relayMintFailure: MobileRelayMintFailure | null
  onUseLan: () => void
  onRetryRelay: () => void
  onCopyRelayDiagnostics: () => void
  platform: Platform
  refreshingNetworkInterfaces: boolean
  revokeDevice: (id: string) => void
  revokingDeviceIds: readonly string[]
  selectedAddress: string | undefined
  setPlatform: (platform: Platform) => void
  showMobileButton: boolean
  showPairedDevices: (deviceCount: number) => void
  stage: MobilePageStage | null
  stepIdx: StepIndex
  toggleMobileSidebarButton: () => void
}

export function MobilePageContent({
  closeMobilePage,
  copyInstallUrl,
  copyPairingCode,
  devices,
  enterFlow,
  generatePairing,
  canGeneratePairing,
  handleAddressChange,
  customAddresses,
  selectedAddressIsCustom,
  onCustomAddressSelect,
  onCustomAddressRemove,
  beforeCustomAddressChange,
  handleBack,
  handleContinue,
  installQrUrl,
  loadNetworkInterfaces,
  networkInterfaces,
  openAndroidInstallGuide,
  openInstallUrl,
  pairAnotherDevice,
  pairLoading,
  connectionMode,
  handleConnectionModeChange,
  pairQrDataUrl,
  pairQrSize,
  pairingUrl,
  pairingQrError,
  relayMintFailure,
  onUseLan,
  onRetryRelay,
  onCopyRelayDiagnostics,
  platform,
  refreshingNetworkInterfaces,
  revokeDevice,
  revokingDeviceIds,
  selectedAddress,
  setPlatform,
  showMobileButton,
  showPairedDevices,
  stage,
  stepIdx,
  toggleMobileSidebarButton
}: MobilePageContentProps): React.JSX.Element {
  const t = useTranslate()
  const topBarMounted = usePelagoTopBarMounted()
  const cloudCompatEnabled = useAppStore((s) => s.settings?.pelagoCloudCompatEnabled === true)
  const openImChannels = (): void => {
    useAppStore.getState().openZtcDashboardPage('integrations', { integrationsTab: 'im-bridge' })
  }
  return (
    <div className="mobile-page-root scrollbar-sleek">
      <MobilePageToolbar
        showMobileButton={showMobileButton}
        onClose={closeMobilePage}
        onToggleMobileSidebarButton={toggleMobileSidebarButton}
      />
      {topBarMounted ? (
        <ul
          data-pelago-mobile-status-strip=""
          aria-label={t('pelago.mobile.statusStripAria', 'Mobile connection overview')}
        >
          <li data-pelago-mobile-status-chip="">
            <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
            {t('pelago.mobile.badgeE2ee', 'End-to-end encrypted (E2EE v2)')}
          </li>
          <li data-pelago-mobile-status-chip="">
            <Wifi className="size-3.5 shrink-0" aria-hidden="true" />
            {t('pelago.mobile.badgeDirect', 'Account-free LAN / Tailscale direct')}
          </li>
          <li data-pelago-mobile-status-chip="">
            <Smartphone className="size-3.5 shrink-0" aria-hidden="true" />
            {devices.length > 0
              ? t('pelago.mobile.badgePairedCount', '{{count}} paired', { count: devices.length })
              : t('pelago.mobile.badgeImReady', 'LAN QR & Feishu / Telegram IM Bridge')}
          </li>
        </ul>
      ) : null}
      <section className="mp-hero">
        <div className="mp-hero-copy">
          {stage === null ? null : stage === 'intro' ? (
            <HeroIntro onStart={enterFlow} />
          ) : stage === 'paired' ? (
            <HeroPaired
              devices={devices}
              onPairAnother={pairAnotherDevice}
              onRevoke={(id) => revokeDevice(id)}
              revokingDeviceIds={revokingDeviceIds}
            />
          ) : (
            <HeroFlow
              stepIdx={stepIdx}
              platform={platform}
              onPlatformChange={setPlatform}
              installQrUrl={installQrUrl}
              installCopy={getInstallCopy(platform, t)}
              onOpenAndroidInstallGuide={openAndroidInstallGuide}
              onOpenInstallUrl={openInstallUrl}
              onCopyInstallUrl={copyInstallUrl}
              pairQrDataUrl={pairQrDataUrl}
              pairQrSize={pairQrSize}
              pairingUrl={pairingUrl}
              pairingQrError={pairingQrError}
              relayMintFailure={relayMintFailure}
              onUseLan={onUseLan}
              onRetryRelay={onRetryRelay}
              onCopyRelayDiagnostics={onCopyRelayDiagnostics}
              pairLoading={pairLoading}
              connectionMode={connectionMode}
              onConnectionModeChange={handleConnectionModeChange}
              onRegeneratePairing={() => generatePairing(true)}
              canGeneratePairing={canGeneratePairing}
              onCopyPairingCode={copyPairingCode}
              networkInterfaces={networkInterfaces}
              customAddresses={customAddresses}
              selectedAddress={selectedAddress}
              selectedAddressIsCustom={selectedAddressIsCustom}
              onSelectedAddressChange={handleAddressChange}
              onCustomAddressSelect={onCustomAddressSelect}
              onCustomAddressRemove={onCustomAddressRemove}
              beforeCustomAddressChange={beforeCustomAddressChange}
              onRefreshNetworkInterfaces={loadNetworkInterfaces}
              refreshingNetworkInterfaces={refreshingNetworkInterfaces}
              onBack={handleBack}
              onContinue={handleContinue}
              onDone={devices.length > 0 ? () => showPairedDevices(devices.length) : undefined}
            />
          )}
        </div>

        {cloudCompatEnabled ? (
          <div
            className="mp-stage"
            aria-label={t('auto.components.mobile.MobilePage.e17393c6a3', 'Phone preview')}
          >
            <Suspense fallback={null}>
              <PhoneCarousel />
            </Suspense>
          </div>
        ) : (
          <aside
            data-pelago-mobile-im-card=""
            className="flex w-full max-w-[600px] flex-col justify-between gap-5 rounded-2xl border border-border bg-card p-(--mp-flow-card-padding) text-card-foreground shadow-xs"
          >
            <div className="space-y-4">
              <div className="flex items-center gap-2">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/50">
                  <MessageSquare className="size-4 text-foreground" aria-hidden />
                </div>
                <span className="rounded-full border border-border bg-accent px-2.5 py-0.5 text-2xs font-medium text-accent-foreground">
                  {t('pelago.mobile.imCardEyebrow', 'Zero Public IP · Official Protocols')}
                </span>
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-semibold tracking-tight text-foreground">
                  {t('pelago.mobile.imCardTitle', 'Control Pelago from Feishu / Telegram')}
                </h2>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t(
                    'pelago.mobile.imCardDesc',
                    'Connect official Feishu Long Connection or Telegram Bot polling with zero public IP — chat with employees, run 0-token commands, and approve governance or tool requests from your phone.'
                  )}
                </p>
              </div>
              <ul className="space-y-2.5 text-xs text-muted-foreground">
                <li className="flex items-start gap-2">
                  <Radio className="mt-0.5 size-3.5 shrink-0 text-foreground/75" aria-hidden />
                  <span>
                    {t(
                      'pelago.mobile.imBulletProtocol',
                      'Outbound Feishu WebSocket & Telegram Bot polling — no webhook or port forwarding.'
                    )}
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <KeyRound className="mt-0.5 size-3.5 shrink-0 text-foreground/75" aria-hidden />
                  <span>
                    {t(
                      'pelago.mobile.imBulletPairing',
                      'One-time 6-digit pairing code and strict chat allowlist stored locally.'
                    )}
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <BellRing className="mt-0.5 size-3.5 shrink-0 text-foreground/75" aria-hidden />
                  <span>
                    {t(
                      'pelago.mobile.imBulletNotify',
                      'Push alerts for task completions, errors, and approval cards.'
                    )}
                  </span>
                </li>
              </ul>
            </div>
            <Button type="button" size="sm" onClick={openImChannels} className="w-full">
              <span>{t('pelago.mobile.imCardAction', 'Configure IM Channels')}</span>
              <ArrowRight className="size-3.5" aria-hidden />
            </Button>
          </aside>
        )}
      </section>

      {cloudCompatEnabled ? (
        <div className="w-full px-5 pb-14">
          <section
            data-pelago-mobile-im-card=""
            className="mx-auto mt-4 flex w-full max-w-4xl flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3.5 shadow-xs"
          >
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/40">
                <MessageSquare className="size-4 text-foreground" aria-hidden />
              </div>
              <div className="min-w-0 space-y-0.5">
                <h3 className="text-xs font-semibold text-foreground">
                  {t('pelago.mobile.imCardTitle', 'Control Pelago from Feishu / Telegram')}
                </h3>
                <p className="text-2xs text-muted-foreground">
                  {t(
                    'pelago.mobile.imCardDesc',
                    'Connect official Feishu Long Connection or Telegram Bot polling with zero public IP — chat with employees, run 0-token commands, and approve governance or tool requests from your phone.'
                  )}
                </p>
              </div>
            </div>
            <Button type="button" size="sm" variant="outline" onClick={openImChannels}>
              <span>{t('pelago.mobile.imCardAction', 'Configure IM Channels')}</span>
              <ArrowRight className="size-3.5" aria-hidden />
            </Button>
          </section>
        </div>
      ) : null}
    </div>
  )
}
