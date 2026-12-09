import type { ContextualTourId } from '../../../../../../shared/feature-education/contextual-tours/contextual-tours'
import type { FeatureInteractionState } from '../../../../../../shared/feature-education/interactions/feature-interactions'

export type BrowserExtensionsTourEligibilityInput = {
  persistedUIReady: boolean
  extensionsEnabled: boolean
  seenIds: readonly ContextualTourId[]
  tourShownThisSession: boolean
  onboardingVisible: boolean
  autoEligible: boolean | null
  featureInteractions: FeatureInteractionState
  sessionStartedAt: number
}

/**
 * Import keeps the first browser visit: the extensions announcement waits for a later app session,
 * never shares a session with another tour, and shows at most once (seen is stamped on first paint).
 */
export function shouldRequestBrowserExtensionsTour(
  input: BrowserExtensionsTourEligibilityInput
): boolean {
  if (!input.persistedUIReady || !input.extensionsEnabled || input.onboardingVisible) {
    return false
  }
  if (input.seenIds.includes('browser-extensions') || input.tourShownThisSession) {
    return false
  }
  // Auto-tour users still owe the browser tour, whose last step is Import; it goes first.
  if (input.autoEligible === true && !input.seenIds.includes('browser')) {
    return false
  }
  // Someone who already opened the puzzle menu has found the feature.
  if (input.featureInteractions['browser-extensions']) {
    return false
  }
  const firstBrowserVisitAt = input.featureInteractions.browser?.firstInteractedAt
  return firstBrowserVisitAt !== undefined && firstBrowserVisitAt < input.sessionStartedAt
}

/** ContextualTourOverlay is retired in v0.1.4 slim mode; kept as a compatibility no-op. */
export function useBrowserExtensionsTour(_enabled: boolean, _toolbarReady: boolean): void {}
