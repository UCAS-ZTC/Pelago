// In-memory retry handler registry & chip transition helpers for failed composer attachments.
import type { NativeChatComposerImageAttachment } from './native-chat-image-attachment'

export type FailedAttachmentRetryHandler = () => void | Promise<void>

const retryHandlers = new Map<string, FailedAttachmentRetryHandler>()

export function registerFailedAttachmentRetry(
  id: string,
  handler: FailedAttachmentRetryHandler
): void {
  retryHandlers.set(id, handler)
}

export function takeFailedAttachmentRetry(id: string): FailedAttachmentRetryHandler | undefined {
  const handler = retryHandlers.get(id)
  if (handler) {
    retryHandlers.delete(id)
  }
  return handler
}

export function hasFailedAttachmentRetry(id: string): boolean {
  return retryHandlers.has(id)
}

export function clearFailedAttachmentRetry(id: string): void {
  retryHandlers.delete(id)
}

export function clearFailedAttachmentRetries(ids: Iterable<string>): void {
  for (const id of ids) {
    retryHandlers.delete(id)
  }
}

export function resetFailedAttachmentRetryRegistry(): void {
  retryHandlers.clear()
}

export function toFailedAttachmentChip(
  chip: NativeChatComposerImageAttachment,
  info: { name?: string; reason?: string }
): NativeChatComposerImageAttachment {
  return {
    ...chip,
    pending: false,
    failed: true,
    ...(info.name ? { failedName: info.name } : {}),
    ...(info.reason ? { failedReason: info.reason } : {})
  }
}

export function toRetryingAttachmentChip(
  chip: NativeChatComposerImageAttachment
): NativeChatComposerImageAttachment {
  const name = chip.pendingName ?? chip.failedName
  return {
    id: chip.id,
    path: chip.path,
    pending: true,
    ...(name ? { pendingName: name } : {})
  }
}

export function clearDroppedFailedRetries(
  before: readonly NativeChatComposerImageAttachment[],
  after: readonly NativeChatComposerImageAttachment[]
): void {
  const kept = new Set(after.map((chip) => chip.id))
  clearFailedAttachmentRetries(before.filter((chip) => !kept.has(chip.id)).map((c) => c.id))
}

export function transitionPendingAttachmentToFailed(
  current: readonly NativeChatComposerImageAttachment[],
  id: string,
  info: { name?: string; reason?: string; retry: FailedAttachmentRetryHandler }
): readonly NativeChatComposerImageAttachment[] | null {
  if (!current.some((chip) => chip.id === id && (chip.pending || chip.failed === true))) {
    return null
  }
  registerFailedAttachmentRetry(id, info.retry)
  return current.map((chip) => (chip.id === id ? toFailedAttachmentChip(chip, info) : chip))
}

export function transitionFailedAttachmentToRetry(
  current: readonly NativeChatComposerImageAttachment[],
  id: string
): {
  next: readonly NativeChatComposerImageAttachment[]
  previousChip: NativeChatComposerImageAttachment
  retry: FailedAttachmentRetryHandler
} | null {
  const previousChip = current.find((chip) => chip.id === id && chip.failed === true)
  if (!previousChip) {
    return null
  }
  const retry = takeFailedAttachmentRetry(id)
  if (!retry) {
    return null
  }
  return {
    next: current.map((chip) => (chip.id === id ? toRetryingAttachmentChip(chip) : chip)),
    previousChip,
    retry
  }
}

/** Runs a retry handler safely so sync throws or async rejections restore failed chip state & handler. */
export function runFailedAttachmentRetrySafely(args: {
  id: string
  previousChip: NativeChatComposerImageAttachment
  retry: FailedAttachmentRetryHandler
  isStillPending: () => boolean
  restoreFailed: (info: {
    name?: string
    reason?: string
    retry: FailedAttachmentRetryHandler
  }) => void
}): void {
  const restoreOnFailure = (error: unknown): void => {
    if (!args.isStillPending()) {
      return
    }
    const reason =
      error instanceof Error && error.message.trim()
        ? error.message.trim()
        : args.previousChip.failedReason
    args.restoreFailed({
      name: args.previousChip.failedName ?? args.previousChip.pendingName,
      reason,
      retry: args.retry
    })
  }
  try {
    void Promise.resolve(args.retry()).catch(restoreOnFailure)
  } catch (error) {
    restoreOnFailure(error)
  }
}

export function createFailedAttachmentChipActions(args: {
  resolveScope: (id: string) => string
  fail: (
    scopeKey: string,
    id: string,
    info: { name?: string; reason?: string; retry: FailedAttachmentRetryHandler }
  ) => boolean
  retry: (scopeKey: string, id: string) => boolean
}): {
  fail: (
    id: string,
    info: { name?: string; reason?: string; retry: FailedAttachmentRetryHandler }
  ) => boolean
  retry: (id: string) => void
} {
  return {
    fail: (id, info) => args.fail(args.resolveScope(id), id, info),
    retry: (id) => void args.retry(args.resolveScope(id), id)
  }
}

/** Interleave pending/failed chips by attachment order so completion cannot reorder thumbnails or numbers. */
export function nativeChatImageRow<T extends { id: string }>(
  images: readonly T[],
  queue: readonly NativeChatComposerImageAttachment[]
): (T | NativeChatComposerImageAttachment)[] {
  const held = new Set(images.map(({ id }) => id))
  const ahead = new Map<string, NativeChatComposerImageAttachment[]>()
  let waiting: NativeChatComposerImageAttachment[] = []
  for (const chip of queue) {
    if (held.has(chip.id)) {
      ahead.set(chip.id, waiting)
      waiting = []
    } else if (chip.pending || chip.failed === true) {
      waiting.push(chip)
    }
  }
  return [...images.flatMap((image) => [...(ahead.get(image.id) ?? []), image]), ...waiting]
}
