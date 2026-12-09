import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { onOnboardingReopened } from '../../components/onboarding/show-onboarding-event'
import { shouldShowOnboarding } from '../../components/onboarding/should-show-onboarding'
import { PELAGO_ONBOARDING_VERSION } from '../../components/ztc-dashboard/pelago-onboarding-preferences'
import { useAppStore } from '../../store/index'
import type { OnboardingState } from '../../../../shared/onboarding/onboarding-state-types'

export type OnboardingGate = ReturnType<typeof useOnboardingAndFeatureTips>

/** Reconciles legacy onboarding completion state while Pelago uses the unified 4-step Welcome Wizard. */
export function useOnboardingAndFeatureTips() {
  const [onboarding, setOnboarding] = useState<OnboardingState | null>(null)
  const [onboardingLoaded, setOnboardingLoaded] = useState(false)
  const reconciledLegacyOnboardingRef = useRef(false)
  const settings = useAppStore((s) => s.settings)

  const applyStartupOnboardingState = useCallback((state: OnboardingState): void => {
    setOnboarding(state)
    setOnboardingLoaded(true)
  }, [])

  useEffect(() => {
    return onOnboardingReopened(setOnboarding)
  }, [])

  useEffect(() => {
    // Reconcile upgraded profiles that already completed Pelago onboarding while upstream closedAt remained null.
    if (
      reconciledLegacyOnboardingRef.current ||
      !onboardingLoaded ||
      !settings ||
      !shouldShowOnboarding(onboarding) ||
      settings.pelagoOnboardingSeenVersion !== PELAGO_ONBOARDING_VERSION
    ) {
      return
    }
    reconciledLegacyOnboardingRef.current = true
    void window.api?.onboarding
      ?.update({ closedAt: Date.now(), outcome: 'completed', checklist: { dismissed: false } })
      .then((next) => setOnboarding(next))
      .catch(() => {
        reconciledLegacyOnboardingRef.current = false
      })
  }, [onboarding, onboardingLoaded, settings])

  const shouldRender = false
  const onboardingActive = shouldShowOnboarding(onboarding)
  return useMemo(
    () => ({
      applyStartupOnboardingState,
      onboarding,
      setOnboarding,
      shouldRender,
      onboardingActive
    }),
    [applyStartupOnboardingState, onboarding, onboardingActive, shouldRender]
  )
}
