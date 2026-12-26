// Lightweight 5-second delayed-Undo deletion queue for conversations so accidental deletes are effortlessly reversible.
import { useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'

export const DELAYED_UNDO_DELETE_MS = 5_000

type PendingDeleteEntry = {
  key: string
  timer: ReturnType<typeof setTimeout>
  commit: () => void | Promise<unknown>
  toastId: string | number | undefined
}

const pendingEntries = new Map<string, PendingDeleteEntry>()
const listeners = new Set<() => void>()
let snapshot: ReadonlySet<string> = new Set()

function emit(): void {
  snapshot = new Set(pendingEntries.keys())
  for (const listener of listeners) {
    listener()
  }
}

export function isChatPendingDeletion(key: string): boolean {
  return pendingEntries.has(key)
}

export function usePendingDeletedChatKeys(): ReadonlySet<string> {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => snapshot,
    () => snapshot
  )
}

/** Cancels a pending delayed delete and restores the item immediately. */
export function cancelDelayedUndoDelete(key: string): boolean {
  const entry = pendingEntries.get(key)
  if (!entry) {
    return false
  }
  clearTimeout(entry.timer)
  pendingEntries.delete(key)
  const toastDismiss: unknown = toast.dismiss
  if (entry.toastId !== undefined && typeof toastDismiss === 'function') {
    toast.dismiss(entry.toastId)
  }
  emit()
  return true
}

/**
 * Optimistically hides a conversation and waits `delayMs` (5s) with an Undo toast
 * before committing permanent deletion.
 */
export function scheduleDelayedUndoDelete({
  key,
  label,
  onCommitDelete,
  delayMs = DELAYED_UNDO_DELETE_MS
}: {
  key: string
  label?: string
  onCommitDelete: () => void | Promise<unknown>
  delayMs?: number
}): void {
  if (pendingEntries.has(key)) {
    return
  }
  const message = label?.trim()
    ? translate('pelago.sidebar.deletedConversationToast', 'Deleted "{{label}}"', {
        label: label.trim()
      })
    : translate('pelago.sidebar.deletedConversationGeneric', 'Conversation deleted')

  const toastOptions = {
    duration: delayMs,
    action: {
      label: translate('pelago.triage.undo', 'Undo'),
      onClick: () => {
        cancelDelayedUndoDelete(key)
      }
    }
  }
  const toastFn: unknown = toast
  const toastInfo: unknown = toast.info
  const toastId =
    typeof toastFn === 'function'
      ? toast(message, toastOptions)
      : typeof toastInfo === 'function'
        ? toast.info(message, toastOptions)
        : undefined

  const timer = setTimeout(() => {
    const entry = pendingEntries.get(key)
    if (!entry) {
      return
    }
    pendingEntries.delete(key)
    emit()
    void Promise.resolve(entry.commit()).catch(() => undefined)
  }, delayMs)

  pendingEntries.set(key, { key, timer, commit: onCommitDelete, toastId })
  emit()
}

export function resetDelayedUndoDeletesForTests(): void {
  for (const entry of pendingEntries.values()) {
    clearTimeout(entry.timer)
  }
  pendingEntries.clear()
  emit()
}
