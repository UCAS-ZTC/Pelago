// Bounded per-scope LIFO undo stack for removed composer attachments (Ctrl/Cmd+Z restore).
import {
  readNativeChatComposerDraft,
  updateNativeChatComposerDraft
} from '../../drafts/native-chat-composer-draft-store'
import { insertImageReferences } from '../../composer/editor/native-chat-composer-image-references'
import type { NativeChatComposerInput } from '../../composer/editor/native-chat-composer-input'
import type { NativeChatComposerImageAttachment } from './native-chat-image-attachment'

export type RemovedComposerAttachmentEntry = {
  id: string
  path: string
  connectionId?: string
  previewUrl?: string
  index: number
  hadInlineReference: boolean
}

type ScopeUndoState = {
  stack: RemovedComposerAttachmentEntry[]
  lastActionWasAttachmentRemove: boolean
}

const MAX_UNDO_DEPTH = 20
const undoByScope = new Map<string, ScopeUndoState>()
const suppressedTextEditDepthByScope = new Map<string, number>()

function revokeBlobPreviewUrlIfUnused(previewUrl: string | undefined): void {
  if (!previewUrl?.startsWith('blob:') || isPreviewUrlRetainedInUndoStack(previewUrl)) {
    return
  }
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(previewUrl)
  }
}

/** True while any scope's attachment undo stack retains this preview URL so it stays valid on Ctrl/Cmd+Z. */
export function isPreviewUrlRetainedInUndoStack(previewUrl: string | undefined): boolean {
  if (!previewUrl) {
    return false
  }
  for (const state of undoByScope.values()) {
    if (state.stack.some((entry) => entry.previewUrl === previewUrl)) {
      return true
    }
  }
  return false
}

/** Suppresses `markComposerTextEdited` during programmatic attachment-reference removal or undo restoration. */
export function withSuppressedAttachmentUndoTextEdit<T>(scopeKey: string, run: () => T): T {
  const nextDepth = (suppressedTextEditDepthByScope.get(scopeKey) ?? 0) + 1
  suppressedTextEditDepthByScope.set(scopeKey, nextDepth)
  try {
    return run()
  } finally {
    const remaining = (suppressedTextEditDepthByScope.get(scopeKey) ?? 1) - 1
    if (remaining <= 0) {
      suppressedTextEditDepthByScope.delete(scopeKey)
    } else {
      suppressedTextEditDepthByScope.set(scopeKey, remaining)
    }
  }
}

function ensureScope(scopeKey: string): ScopeUndoState {
  let state = undoByScope.get(scopeKey)
  if (!state) {
    state = { stack: [], lastActionWasAttachmentRemove: false }
    undoByScope.set(scopeKey, state)
  }
  return state
}

export function recordRemovedComposerAttachment(
  scopeKey: string,
  entry: RemovedComposerAttachmentEntry
): void {
  const state = ensureScope(scopeKey)
  state.stack.push(entry)
  if (state.stack.length > MAX_UNDO_DEPTH) {
    const evicted = state.stack.shift()
    revokeBlobPreviewUrlIfUnused(evicted?.previewUrl)
  }
  state.lastActionWasAttachmentRemove = true
}

export function recordRemovedAttachmentIfEligible(
  scopeKey: string,
  attachments: readonly NativeChatComposerImageAttachment[],
  id: string,
  hadInlineReference: boolean
): void {
  const idx = attachments.findIndex((item) => item.id === id)
  const existing = idx !== -1 ? attachments[idx] : undefined
  if (!existing || existing.pending || existing.failed || !existing.path) {
    return
  }
  recordRemovedComposerAttachment(scopeKey, {
    id: existing.id,
    path: existing.path,
    ...(existing.connectionId ? { connectionId: existing.connectionId } : {}),
    ...(existing.previewUrl ? { previewUrl: existing.previewUrl } : {}),
    index: idx,
    hadInlineReference
  })
}

/** Restores the most recently removed attachment into the draft store & inline references. */
export function undoRemovedAttachmentIntoDraft(args: {
  scopeKey: string
  imageReferences: boolean
  editor: NativeChatComposerInput | null
  setPreview: (id: string, previewUrl?: string) => void
}): boolean {
  if (!canUndoComposerAttachmentRemoval(args.scopeKey)) {
    return false
  }
  const restored = popRemovedComposerAttachment(args.scopeKey)
  if (!restored) {
    return false
  }
  const existing = readNativeChatComposerDraft(args.scopeKey).images
  if (!existing.some((img) => img.id === restored.id)) {
    const next = [...existing]
    const at = Math.max(0, Math.min(restored.index, next.length))
    next.splice(at, 0, {
      id: restored.id,
      path: restored.path,
      ...(restored.connectionId ? { connectionId: restored.connectionId } : {})
    })
    updateNativeChatComposerDraft(args.scopeKey, { images: next }, 'immediate')
  }
  if (restored.previewUrl) {
    args.setPreview(restored.id, restored.previewUrl)
  }
  if (restored.hadInlineReference && args.imageReferences) {
    withSuppressedAttachmentUndoTextEdit(args.scopeKey, () => {
      insertImageReferences(args.scopeKey, args.editor, [restored.id])
    })
  }
  return true
}

/** Called on regular draft text edits so Ctrl/Cmd+Z stays with native text undo after typing. */
export function markComposerTextEdited(scopeKey: string): void {
  if ((suppressedTextEditDepthByScope.get(scopeKey) ?? 0) > 0) {
    return
  }
  const state = undoByScope.get(scopeKey)
  if (state) {
    state.lastActionWasAttachmentRemove = false
  }
}

export function canUndoComposerAttachmentRemoval(scopeKey: string): boolean {
  const state = undoByScope.get(scopeKey)
  return Boolean(state && state.lastActionWasAttachmentRemove && state.stack.length > 0)
}

export function popRemovedComposerAttachment(
  scopeKey: string
): RemovedComposerAttachmentEntry | null {
  const state = undoByScope.get(scopeKey)
  if (!state || state.stack.length === 0) {
    return null
  }
  const popped = state.stack.pop() ?? null
  if (state.stack.length === 0) {
    state.lastActionWasAttachmentRemove = false
  }
  return popped
}

export function clearComposerAttachmentUndoStack(scopeKey: string): void {
  const removed = undoByScope.get(scopeKey)
  undoByScope.delete(scopeKey)
  if (removed) {
    for (const entry of removed.stack) {
      revokeBlobPreviewUrlIfUnused(entry.previewUrl)
    }
  }
}

export function resetComposerAttachmentUndoStacksForTests(): void {
  const entries = [...undoByScope.values()].flatMap((s) => s.stack)
  undoByScope.clear()
  suppressedTextEditDepthByScope.clear()
  for (const entry of entries) {
    revokeBlobPreviewUrlIfUnused(entry.previewUrl)
  }
}
