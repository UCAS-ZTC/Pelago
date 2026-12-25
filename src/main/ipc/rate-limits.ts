import { ipcMain } from 'electron'
import { createTrustedIpcRegistrar } from './renderer-requests/main-renderer-sender-trust'
import type { RateLimitService } from '../rate-limits/service/rate-limit-service'
import type {
  RateLimitRuntimeTarget,
  RuntimeTargetUsageProvider
} from '../../shared/agent-usage/rate-limits/rate-limit-types'
import type { CodexAccountService } from '../codex-accounts/service'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { getSelectedClaudeAccountIdForTarget } from '../claude-accounts/selection/runtime-selection'
import { getSelectedCodexAccountIdForTarget } from '../codex-accounts/account-management/runtime-selection'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'

export function registerRateLimitHandlers(
  rateLimits: RateLimitService,
  codexAccounts: CodexAccountService,
  getSettings: () => GlobalSettings,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle('rateLimits:get', 'main-only', () => rateLimits.getState())
  trustedIpc.handle(
    'rateLimits:refresh',
    'main-only',
    (_event, displayedAccounts?: RuntimeTargetUsageProvider[]) =>
      rateLimits.refresh(Array.isArray(displayedAccounts) ? displayedAccounts : [])
  )
  trustedIpc.handle('rateLimits:refreshOnOwnerReturn', 'main-only', () =>
    rateLimits.refreshOnOwnerReturn()
  )
  trustedIpc.handle(
    'rateLimits:refreshCodexForTarget',
    'main-only',
    (_event, target: RateLimitRuntimeTarget) => rateLimits.refreshCodexForTarget(target, true)
  )
  // Why: managed desktop resets must share the mobile mutation queue and durable ledger.
  trustedIpc.handle('rateLimits:consumeCodexResetCredit', 'main-only', () =>
    codexAccounts.consumeCurrentRateLimitResetCredit()
  )
  trustedIpc.handle(
    'rateLimits:refreshClaudeForTarget',
    'main-only',
    (_event, target: RateLimitRuntimeTarget) => rateLimits.refreshClaudeForTarget(target, true)
  )
  trustedIpc.handle(
    'rateLimits:fetchInactiveClaudeAccounts',
    'main-only',
    (_event, nativeChatPreview?: boolean) =>
      rateLimits.fetchInactiveClaudeAccountsOnOpen(nativeChatPreview === true)
  )
  trustedIpc.handle('rateLimits:fetchInactiveCodexAccounts', 'main-only', () =>
    rateLimits.fetchInactiveCodexAccountsOnOpen()
  )
  trustedIpc.handle('rateLimits:refreshGrok', 'main-only', () => rateLimits.refreshGrok())
  trustedIpc.handle('rateLimits:refreshCursor', 'main-only', () => rateLimits.refreshCursor())
  trustedIpc.handle('rateLimits:refreshCopilot', 'main-only', () => rateLimits.refreshCopilot())
  trustedIpc.handle('rateLimits:refreshOpenCodeGo', 'main-only', () =>
    rateLimits.refreshOpenCodeGo()
  )
  trustedIpc.handle('rateLimits:refreshZcode', 'main-only', () => rateLimits.refreshZcode())
  trustedIpc.handle('rateLimits:refreshDeepSeek', 'main-only', () => rateLimits.refreshDeepSeek())
  // Why: a focused WSL host's distro usage is read without switching the desktop's own target.
  trustedIpc.handle(
    'rateLimits:readUsageForRuntimeTarget',
    'main-only',
    (
      _event,
      target: RateLimitRuntimeTarget,
      providers: RuntimeTargetUsageProvider[],
      explicit?: boolean
    ) =>
      rateLimits.readUsageForRuntimeTarget(
        target,
        providers,
        () => {
          const settings = getSettings()
          return {
            claude: getSelectedClaudeAccountIdForTarget(settings, target),
            codex: getSelectedCodexAccountIdForTarget(settings, target)
          }
        },
        explicit === true
      )
  )
}
