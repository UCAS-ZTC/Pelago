// Least-privilege Quick Chat IPC handlers for storing/dropping kept secrets in this computer's vault.
import {
  PelagoDropKeptSecretsParams,
  PelagoKeepSecretsParams
} from '../../../shared/ztc-bots/pelago-company-tool'
import {
  QUICK_CHAT_CHANNELS,
  type QuickChatKeepSecretsResult
} from '../../../shared/window-surfaces/quick-chat-types'
import {
  getHostPelagoCredentialVaultStore,
  PelagoCredentialVaultError
} from '../../bots/pelago-vault/pelago-credential-vault-store'
import type {
  createTrustedIpcRegistrar,
  TrustedIpcSenderEvent
} from '../../ipc/renderer-requests/main-renderer-sender-trust'
import { assertQuickChatIpcSender } from './quick-chat-ipc-trust'

async function safeVaultCall<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    // Only surface our own vault messages so unexpected errors never echo secret text back.
    throw new Error(
      error instanceof PelagoCredentialVaultError ? error.message : 'That could not be done.'
    )
  }
}

export function registerQuickChatKeptSecretsHandlers(
  trustedIpc: ReturnType<typeof createTrustedIpcRegistrar>
): void {
  trustedIpc.handle(
    QUICK_CHAT_CHANNELS.keepSecrets,
    'guest-explicit',
    async (event, rawPayload: unknown): Promise<QuickChatKeepSecretsResult> => {
      assertQuickChatIpcSender(event as TrustedIpcSenderEvent, QUICK_CHAT_CHANNELS.keepSecrets)
      const parsed = PelagoKeepSecretsParams.parse(rawPayload)
      return safeVaultCall(async () => {
        const store = getHostPelagoCredentialVaultStore()
        const status = await store.listEntries()
        if (!status.available || status.protection?.kind !== 'os-keychain') {
          return { available: false, refs: [] }
        }
        const refs = await store.keepSecrets(parsed)
        return { available: true, refs }
      })
    }
  )

  trustedIpc.handle(
    QUICK_CHAT_CHANNELS.dropKeptSecrets,
    'guest-explicit',
    async (event, rawPayload: unknown): Promise<{ dropped: number }> => {
      assertQuickChatIpcSender(event as TrustedIpcSenderEvent, QUICK_CHAT_CHANNELS.dropKeptSecrets)
      const parsed = PelagoDropKeptSecretsParams.parse(rawPayload)
      return safeVaultCall(async () => ({
        dropped: await getHostPelagoCredentialVaultStore().dropKeptSecrets(parsed.refs)
      }))
    }
  )
}
