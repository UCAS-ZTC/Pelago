import { app, clipboard, ClipboardItem } from 'electron'
import { publishClipboardText } from './clipboard-text-publisher'

// A copied secret (a webhook key) leaves the clipboard after a minute, unless something else replaced it.
export const SECRET_CLIPBOARD_CLEAR_MS = 60_000
const MIN_SECRET_CLEAR_MS = 5_000

type SecretClipboardDeps<Timer> = {
  readText: () => Promise<string>
  clear: () => Promise<void>
  clearSync?: () => void
  setTimer: (run: () => void, ms: number) => Timer
  clearTimer: (timer: Timer) => void
}

export function createSecretClipboardClearer<Timer>(deps: SecretClipboardDeps<Timer>): {
  schedule: (text: string, clearAfterMs?: number) => void
  clearPendingOnQuit: () => void
} {
  let pending: Timer | null = null
  let generation = 0
  return {
    schedule: (text, clearAfterMs = SECRET_CLIPBOARD_CLEAR_MS) => {
      if (pending !== null) {
        deps.clearTimer(pending)
      }
      const delay = Number.isFinite(clearAfterMs)
        ? Math.min(
            SECRET_CLIPBOARD_CLEAR_MS,
            Math.max(MIN_SECRET_CLEAR_MS, Math.round(clearAfterMs))
          )
        : SECRET_CLIPBOARD_CLEAR_MS
      const scheduled = ++generation
      pending = deps.setTimer(() => {
        pending = null
        void deps
          .readText()
          // A newer secret supersedes a read already in flight.
          .then((current) =>
            current === text && scheduled === generation ? deps.clear() : undefined
          )
          .catch((error: unknown) => {
            console.error('[clipboard] secret clear failed', error)
          })
      }, delay)
    },
    clearPendingOnQuit: () => {
      if (pending === null) {
        return
      }
      deps.clearTimer(pending)
      pending = null
      generation += 1
      try {
        deps.clearSync?.()
      } catch {
        // Best effort during app shutdown.
      }
    }
  }
}

const hostSecretClearer = createSecretClipboardClearer({
  readText: () => clipboard.readText(),
  // The same publisher wrote the secret: on Wayland only its helper owns the clipboard.
  clear: () => publishClipboardText('', 'ordinary'),
  clearSync: () => clipboard.clear(),
  setTimer: (run, ms) => setTimeout(run, ms),
  clearTimer: (timer) => clearTimeout(timer)
})

let quitHookRegistered = false
function ensureSecretQuitClearHook(): void {
  if (quitHookRegistered || typeof app?.on !== 'function') {
    return
  }
  quitHookRegistered = true
  app.on('before-quit', () => {
    hostSecretClearer.clearPendingOnQuit()
  })
}

/** Wired to the system clipboard, for clipboard:writeSecretText. */
export function clearSecretFromClipboard(text: string, clearAfterMs?: number): void {
  ensureSecretQuitClearHook()
  hostSecretClearer.schedule(text, clearAfterMs)
}

/** Writes secret text with OS history/cloud-sync exclusion markers atomically when supported, falling back to plain write. */
export async function writeConcealedSecretClipboardText(text: string): Promise<void> {
  if (
    (process.platform === 'win32' || process.platform === 'darwin') &&
    typeof ClipboardItem === 'function' &&
    typeof clipboard.write === 'function'
  ) {
    try {
      const items: Record<string, Blob> = {
        'text/plain': new Blob([text], { type: 'text/plain' })
      }
      if (process.platform === 'win32') {
        items[
          'electron application/osclipboard;format="ExcludeClipboardContentFromMonitorProcessing"'
        ] = new Blob([new Uint8Array([1, 0, 0, 0])])
        items['electron application/osclipboard;format="CanIncludeInClipboardHistory"'] = new Blob([
          new Uint8Array([0, 0, 0, 0])
        ])
        items['electron application/osclipboard;format="CanUploadToCloudClipboard"'] = new Blob([
          new Uint8Array([0, 0, 0, 0])
        ])
      } else {
        items['electron application/osclipboard;format="org.nspasteboard.ConcealedType"'] =
          new Blob([new Uint8Array(0)])
        items['electron application/osclipboard;format="org.nspasteboard.TransientType"'] =
          new Blob([new Uint8Array(0)])
      }
      await clipboard.write([new ClipboardItem(items)])
      return
    } catch {
      // Fall back to standard publisher if custom OS formats are unsupported in this environment.
    }
  }
  await publishClipboardText(text, 'ordinary')
}

/** Handles `clipboard:writeSecretText` IPC payload (plain string or `{ text, clearAfterMs }`). */
export async function handleWriteSecretClipboardPayload(
  payload: string | { text: string; clearAfterMs?: number }
): Promise<{ clearsLater: boolean }> {
  const text = typeof payload === 'string' ? payload : payload?.text
  const clearAfterMs = typeof payload === 'string' ? undefined : payload?.clearAfterMs
  if (typeof text !== 'string') {
    throw new Error('Clipboard secret must be a string')
  }
  await writeConcealedSecretClipboardText(text)
  clearSecretFromClipboard(text, clearAfterMs)
  return { clearsLater: true }
}
