import { app, type IpcMainInvokeEvent } from 'electron'
import { assessSecretProtection } from '../../host/electron-secret-store'
import { guardedSafeStorage } from '../../host/safe-storage-availability'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import { isTrustedUIRenderer } from '../ui'

// Never expose a general-purpose OS decryption endpoint to the renderer.
const domain = 'pelago.shared-draft.v1'
const LEGACY_DRAFT_KEY_RE = /^(?:memory|soul):\[/
const V2_DRAFT_KEY_RE =
  /^pelago-draft:v2:(?:soul|memory-add|topic|dept-memory|channel-purpose|fact-edit):[A-Za-z0-9_-]{16,128}$/

function isTrustedMainFrameEvent(event: IpcMainInvokeEvent): boolean {
  return (
    isTrustedUIRenderer(event.sender) &&
    event.senderFrame !== null &&
    event.senderFrame === event.sender.mainFrame
  )
}

function hasOsDraftProtection(): boolean {
  return !app.commandLine.hasSwitch('use-mock-keychain') && assessSecretProtection().level === 'os'
}

function isValidDraftKey(mode: unknown, key: string): boolean {
  if (key.length > 8192) {
    return false
  }
  if (V2_DRAFT_KEY_RE.test(key)) {
    return true
  }
  // Legacy plaintext-scoped keys are strictly read-only for one-time migration to v2 hashed keys.
  return mode === 'open' && LEGACY_DRAFT_KEY_RE.test(key)
}

export function getDraftProtectionStatus(event: IpcMainInvokeEvent): 'os' | 'session-only' {
  if (!isTrustedMainFrameEvent(event)) {
    return 'session-only'
  }
  try {
    return hasOsDraftProtection() ? 'os' : 'session-only'
  } catch {
    return 'session-only'
  }
}

export async function protectSharedDraft(
  event: IpcMainInvokeEvent,
  mode: unknown,
  key: unknown,
  data: unknown
): Promise<string | null> {
  if (
    !isTrustedMainFrameEvent(event) ||
    typeof key !== 'string' ||
    !isValidDraftKey(mode, key) ||
    typeof data !== 'string' ||
    !data ||
    data.length > 16 * 1024 * 1024
  ) {
    return null
  }
  try {
    if (!hasOsDraftProtection()) {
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
      if (
        entry?.domain === domain &&
        entry.profile === profile &&
        entry.key === key &&
        typeof entry.data === 'string'
      ) {
        return entry.data
      }
    }
  } catch {
    // Never include plaintext, ciphertext or provider diagnostics in IPC errors.
    return null
  }
  return null
}
