// Cross-platform OS drag-out helper for file chips and deliverables (Electron startDrag IPC + clean web fallback).
import type React from 'react'

const LOCAL_ABSOLUTE_PATH_RE = /^(?:[a-zA-Z]:[\\/]|\/)/

export function isLocalDraggableFilePath(filePath: string | null | undefined): filePath is string {
  if (typeof filePath !== 'string') {
    return false
  }
  const trimmed = filePath.trim()
  return trimmed.length > 0 && LOCAL_ABSOLUTE_PATH_RE.test(trimmed)
}

/**
 * Wires native Electron OS file drag-out on `onDragStart` when available,
 * with a safe `dataTransfer` fallback for web/non-Electron contexts.
 */
export function handleOsFileDragStart(
  event: Pick<React.DragEvent, 'preventDefault' | 'dataTransfer'>,
  filePath: string | null | undefined
): boolean {
  if (!isLocalDraggableFilePath(filePath)) {
    return false
  }
  const startDrag =
    typeof window !== 'undefined'
      ? (window.api?.app as { startDragFile?: (p: string) => void } | undefined)?.startDragFile
      : undefined
  if (typeof startDrag === 'function') {
    event.preventDefault()
    startDrag(filePath)
    return true
  }
  try {
    event.dataTransfer?.setData('text/plain', filePath)
    const name = filePath.split(/[\\/]/).pop() ?? 'file'
    const normalized = filePath.replace(/\\/g, '/')
    const fileUrl = normalized.startsWith('/') ? `file://${normalized}` : `file:///${normalized}`
    event.dataTransfer?.setData('DownloadURL', `application/octet-stream:${name}:${fileUrl}`)
  } catch {
    // Ignore restricted dataTransfer in synthetic test events.
  }
  return false
}
