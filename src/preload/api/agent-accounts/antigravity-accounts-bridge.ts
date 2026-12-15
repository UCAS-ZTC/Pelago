import type { AntigravityAccountSelectionChange } from '../../../shared/agent-accounts/antigravity/antigravity-account-types'
import type { AntigravityAccountsApi } from './agent-account-api'

export const antigravityAccountsApi = {
  // Retired IPC channel (no main-process emitter); retained as no-op for AntigravityAccountsApi compatibility.
  onSelectedElsewhere: (_callback: (change: AntigravityAccountSelectionChange) => void) => () => {}
} satisfies AntigravityAccountsApi
