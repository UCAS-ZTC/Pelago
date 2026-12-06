import type { OnboardingState } from '../../../../shared/onboarding/onboarding-state-types'
import { openPelagoWelcomeWizard } from '../ztc-dashboard/pelago-onboarding-preferences'

const ONBOARDING_REOPENED_EVENT = 'orca:onboarding-reopened'

export function showOnboardingFromRenderer(): void {
  // Route all onboarding reopen triggers directly to Pelago's unified 4-step wizard.
  openPelagoWelcomeWizard(1)
}

export function syncOnboardingState(state: OnboardingState): void {
  window.dispatchEvent(
    new CustomEvent<OnboardingState>(ONBOARDING_REOPENED_EVENT, { detail: state })
  )
}

export function onOnboardingReopened(callback: (state: OnboardingState) => void): () => void {
  const listener = (event: Event): void => {
    callback((event as CustomEvent<OnboardingState>).detail)
  }
  window.addEventListener(ONBOARDING_REOPENED_EVENT, listener)
  return () => window.removeEventListener(ONBOARDING_REOPENED_EVENT, listener)
}
