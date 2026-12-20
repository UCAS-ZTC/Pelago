import { app, type IpcMainInvokeEvent } from 'electron'
import { assessSecretProtection } from '../../host/electron-secret-store'
import { guardedSafeStorage } from '../../host/safe-storage-availability'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { isTrustedUIRenderer } from '../ui'

// Never expose a general-purpose OS decryption endpoint to the renderer.
const domain = 'pelago.shared-draft.v1'
export async function protectSharedDraft(
  event: IpcMainInvokeEvent,
  mode: unknown,
  key: unknown,
  data: unknown
): Promise<string | null> {
  if (!isTrustedUIRenderer(event.sender) || event.senderFrame !== event.sender.mainFrame ||
      typeof key !== 'string' || key.length > 8192 || !/^(memory|soul):\[/.test(key) ||
      typeof data !== 'string' || !data || data.length > 16 * 1024 * 1024) {
    return null
  }
  try {
    if (app.commandLine.hasSwitch('use-mock-keychain') || assessSecretProtection().level !== 'os') {
      return null
    }
    const profile = getProfileUserDataPath()
    if (mode === 'seal') {
      const envelope = JSON.stringify({ domain, profile, key, data })
      if (Buffer.byteLength(envelope) > 10 * 1024 * 1024) {
        return null
      }
      return (await guardedSafeStorage.encryptStringAsync(envelope)).toString('base64')
    }
    if (mode === 'open') {
      const plain = await guardedSafeStorage.decryptStringAsync(Buffer.from(data, 'base64'))
      const entry = JSON.parse(plain)
      if (entry?.domain === domain && entry.profile === profile && entry.key === key &&
          typeof entry.data === 'string') {
        return entry.data
      }
    }
  } catch {
    // Never include plaintext, ciphertext or provider diagnostics in IPC errors.
    return null
  }
  return null
}
