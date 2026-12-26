export type {
  Mv3BridgeStatus,
  Mv3BrowserTabInfo,
  Mv3PelagoTabGroupSummary,
  Mv3RemoteInputEvent,
  Mv3RemoteScreencastFrame,
  Mv3SensitiveActionCategory,
  Mv3SensitiveActionTakeover,
  Mv3TakeoverDecision,
  Mv3TargetInspection
} from '../../../shared/browser/mv3-extension/mv3-bridge-contracts'
import type { Mv3SensitiveActionTakeover } from '../../../shared/browser/mv3-extension/mv3-bridge-contracts'

export class Mv3BridgeError extends Error {
  readonly code: string
  readonly takeover?: Mv3SensitiveActionTakeover

  constructor(code: string, message: string, takeover?: Mv3SensitiveActionTakeover) {
    super(message)
    this.name = 'Mv3BridgeError'
    this.code = code
    if (takeover) {
      this.takeover = takeover
    }
  }
}
