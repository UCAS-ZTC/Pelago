// Validated native OS drag-out IPC helper (`webContents.startDrag`) with safe file checks and icon fallback.
import fs from 'node:fs'
import path from 'node:path'
import { ipcMain, nativeImage } from 'electron'
import { isTrustedUIRenderer } from './ui'

// Minimal 16x16 transparent PNG data URL fallback so synchronous `startDrag` never misses the OS gesture.
const FALLBACK_DRAG_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAQAAAC1+jfqAAAAEElEQVR42mNkIAAYRxWMJAAABAABa8/1tQAAAABJRU5ErkJggg=='

export function resolveDraggableLocalFile(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string') {
    return null
  }
  const trimmed = rawPath.trim()
  if (!trimmed || !path.isAbsolute(trimmed)) {
    return null
  }
  const resolved = path.resolve(trimmed)
  try {
    const stat = fs.statSync(resolved)
    return stat.isFile() ? resolved : null
  } catch {
    return null
  }
}

export function registerOsFileDragOutIpc(): void {
  ipcMain.on('app:startDragFile', (event, rawPath: unknown) => {
    if (!isTrustedUIRenderer(event.sender) || event.sender.isDestroyed()) {
      return
    }
    const resolved = resolveDraggableLocalFile(rawPath)
    if (!resolved) {
      return
    }
    const icon = nativeImage.createFromDataURL(FALLBACK_DRAG_ICON_DATA_URL)
    event.sender.startDrag({ file: resolved, icon })
  })
}
