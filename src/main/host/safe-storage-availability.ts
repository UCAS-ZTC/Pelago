import { app, safeStorage } from 'electron'

let withheldReason: string | null = null
let windowsEncryptionReady = false
let windowsProbeCompleted = false

// Only Windows guarantees the synchronous provider after Electron ready.
// Other platforms can require a keychain prompt and must respect the serve guard.
export async function prepareWindowsSafeStorage(): Promise<void> {
  if (process.platform !== 'win32' || withheldReason !== null || !app.isReady() ||
      typeof safeStorage.isAsyncEncryptionAvailable !== 'function') {
    return
  }
  try {
    windowsEncryptionReady = await safeStorage.isAsyncEncryptionAvailable()
    windowsProbeCompleted = true
  } catch {
    // A failed async probe must not disable the existing synchronous vault.
    windowsEncryptionReady = false
    windowsProbeCompleted = false
  }
}

/** Withhold synchronous safeStorage calls after a probe finds an unreachable keychain, avoiding headless prompt hangs. */
export function withholdSafeStorage(reason: string): void {
  withheldReason ??= reason
}

export function safeStorageWithheldReason(): string | null {
  return withheldReason
}

export class SafeStorageWithheldError extends Error {
  constructor(reason: string) {
    super(`secrets_unavailable: ${reason}`)
    this.name = 'SafeStorageWithheldError'
  }
}

/** `safeStorage` behind the run-wide withhold; use this, never `electron.safeStorage`. */
export const guardedSafeStorage = {
  async encryptStringAsync(plainText: string): Promise<Buffer> {
    if (withheldReason !== null) {
      throw new SafeStorageWithheldError(withheldReason)
    }
    return safeStorage.encryptStringAsync(plainText)
  },
  async decryptStringAsync(cipher: Buffer): Promise<string> {
    if (withheldReason !== null) {
      throw new SafeStorageWithheldError(withheldReason)
    }
    return (await safeStorage.decryptStringAsync(cipher)).result
  },
  isEncryptionAvailable(): boolean {
    if (withheldReason !== null) {
      return false
    }
    if (windowsProbeCompleted) {
      return windowsEncryptionReady
    }
    return safeStorage.isEncryptionAvailable()
  },
  encryptString(plainText: string): Buffer {
    if (withheldReason !== null) {
      throw new SafeStorageWithheldError(withheldReason)
    }
    return safeStorage.encryptString(plainText)
  },
  decryptString(cipher: Buffer): string {
    if (withheldReason !== null) {
      throw new SafeStorageWithheldError(withheldReason)
    }
    return safeStorage.decryptString(cipher)
  }
}
