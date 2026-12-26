// Visibility & state resolver for the Focus Mode Floating Frosted-Glass Chat Capsule.
import type { AppState } from '@/store/types'

export type FocusCapsuleVisibilityInput = {
  activeView: AppState['activeView']
  isEngineeringMode: boolean
  zenMode: boolean
  rightAgentOpen: boolean
  hasActiveWorktree: boolean
  showDedicatedIdeEditor: boolean
  hasVisibleBrowserPane: boolean
  hasOpenDiffOrEditor?: boolean
  narrowMode?: boolean
}

export type FocusCapsuleModeReason =
  | 'hidden'
  | 'engineering-collapsed-agent'
  | 'zen-focus'
  | 'browser-workspace'

export function resolveFocusCapsuleVisibility(
  input: FocusCapsuleVisibilityInput
): { visible: boolean; reason: FocusCapsuleModeReason } {
  if (input.activeView !== 'terminal') {
    return { visible: false, reason: 'hidden' }
  }

  // Zen focus mode with AI chat pane hidden/collapsed.
  if (input.zenMode && !input.rightAgentOpen) {
    return { visible: true, reason: 'zen-focus' }
  }

  // Engineering mode full-screen code editor, Diff viewer, or Browser workspace when right AI pane is collapsed.
  if (
    input.isEngineeringMode &&
    !input.rightAgentOpen &&
    (input.hasActiveWorktree ||
      input.showDedicatedIdeEditor ||
      input.hasVisibleBrowserPane ||
      input.hasOpenDiffOrEditor === true)
  ) {
    return { visible: true, reason: 'engineering-collapsed-agent' }
  }

  // Dedicated browser workspace when AI pane is not currently expanded.
  if (input.hasVisibleBrowserPane && !input.rightAgentOpen) {
    return { visible: true, reason: 'browser-workspace' }
  }

  return { visible: false, reason: 'hidden' }
}
