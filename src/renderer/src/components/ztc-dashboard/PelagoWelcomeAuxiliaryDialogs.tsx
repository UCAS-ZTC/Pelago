// Auxiliary dialogs (Model Connect & Escape skip confirmation) and theme-baseline hook for PelagoWelcomeDialog.
import { useState } from 'react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { ownBotHost, useLiveBotHosts } from '@/lib/bot-hosts'
import {
  toRuntimeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import {
  captureThemeLookSettings,
  type ThemeLookSettings
} from '../onboarding/onboarding-theme-look-settings'
import { OnboardingSkipConfirmationDialog } from '../onboarding/OnboardingSkipConfirmationDialog'
import type { PelagoPrimaryFocus } from './pelago-onboarding-preferences'
import { PelagoWelcomeModelConnect } from './PelagoWelcomeModelConnect'
import type { ZtcCardsRuntimeTarget } from './ztc-cards-client'

export function useResolvedWelcomeHost(target?: ZtcCardsRuntimeTarget): {
  resolvedHostId: ExecutionHostId
  resolvedTarget: ZtcCardsRuntimeTarget
} {
  const liveHosts = useLiveBotHosts()
  const localHost = ownBotHost()
  const fallbackHost =
    isWebClientLocation() || !liveHosts.some((h) => h.hostId === localHost.hostId)
      ? (liveHosts[0] ?? localHost)
      : localHost
  const resolvedHostId =
    target?.kind === 'environment'
      ? toRuntimeExecutionHostId(target.environmentId)
      : fallbackHost.hostId
  const resolvedTarget: ZtcCardsRuntimeTarget = target ?? fallbackHost.target
  return { resolvedHostId, resolvedTarget }
}

export function resolveWelcomePrimaryCtaLabel({
  hasBlueprint,
  primaryFocus,
  t
}: {
  hasBlueprint: boolean
  primaryFocus: PelagoPrimaryFocus
  t: (key: string, fallback: string) => string
}): string {
  if (hasBlueprint) {
    return t('ztc.onboarding.launch.deployAndEnter', 'Launch Company')
  }
  if (primaryFocus === 'code') {
    return t('ztc.onboarding.step3.enterCode', 'Open Code Workbench')
  }
  if (primaryFocus === 'team') {
    return t('ztc.onboarding.step3.enterTeam', 'Open Team Space')
  }
  return t('ztc.onboarding.step3.enterHome', 'Start using Pelago')
}

export function usePelagoWelcomeThemeBaseline(
  open: boolean,
  settings: GlobalSettings | null
): ThemeLookSettings | null {
  const [themeBaseline, setThemeBaseline] = useState<{
    sessionOpen: boolean
    snapshot: ThemeLookSettings | null
  }>(() => ({
    sessionOpen: open,
    snapshot: open && settings ? captureThemeLookSettings(settings) : null
  }))
  if (open && (!themeBaseline.sessionOpen || (themeBaseline.snapshot === null && settings))) {
    setThemeBaseline({
      sessionOpen: true,
      snapshot: settings ? captureThemeLookSettings(settings) : null
    })
  } else if (!open && themeBaseline.sessionOpen) {
    setThemeBaseline({ sessionOpen: false, snapshot: null })
  }
  return themeBaseline.snapshot ?? (open && settings ? captureThemeLookSettings(settings) : null)
}

export function PelagoWelcomeAuxiliaryDialogs({
  open,
  addFabricOpen,
  onAddFabricOpenChange,
  existingIds,
  target,
  onModelChanged,
  skipConfirmOpen,
  onSkipConfirmOpenChange,
  onConfirmSkip
}: {
  open: boolean
  addFabricOpen: boolean
  onAddFabricOpenChange: (open: boolean) => void
  existingIds: ReadonlySet<string>
  target: ZtcCardsRuntimeTarget
  onModelChanged: () => void
  skipConfirmOpen: boolean
  onSkipConfirmOpenChange: (open: boolean) => void
  onConfirmSkip: () => void
}): React.JSX.Element {
  return (
    <>
      <PelagoWelcomeModelConnect
        open={open && addFabricOpen}
        onOpenChange={onAddFabricOpenChange}
        existingIds={existingIds}
        target={target}
        onChanged={onModelChanged}
      />
      <OnboardingSkipConfirmationDialog
        open={open && skipConfirmOpen}
        onOpenChange={onSkipConfirmOpenChange}
        onSkip={onConfirmSkip}
      />
    </>
  )
}
