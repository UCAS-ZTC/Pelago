import { useCallback, useEffect, useRef, useState } from 'react'
import { NATIVE_CHAT_ROOT_SELECTOR } from '@/components/native-chat/paste/native-chat-paste-request'
import type { ChatApproval } from '../../../../../shared/native-chat/input/native-chat-interactive-prompt'

/** Duration after the last composer keystroke during which arriving approvals must not steal focus. */
export const COMPOSER_TYPING_APPROVAL_GUARD_MS = 1500

const lastKeystrokeByScope = new Map<string, number>()
const scopeListeners = new Map<string, Set<() => void>>()

function notifyScope(scopeKey: string): void {
  scopeListeners.get(scopeKey)?.forEach((listener) => listener())
}

/** Records a user keystroke in the composer for `scopeKey` so arriving approvals defer focus. */
export function recordComposerKeystroke(scopeKey: string, now: number = Date.now()): void {
  if (!scopeKey) {
    return
  }
  lastKeystrokeByScope.set(scopeKey, now)
  notifyScope(scopeKey)
}

/** Clears the recorded typing timestamp for `scopeKey` (e.g. on blur or test teardown). */
export function clearComposerKeystroke(scopeKey: string): void {
  if (lastKeystrokeByScope.delete(scopeKey)) {
    notifyScope(scopeKey)
  }
}

/** Test-only helper to reset all recorded composer typing timestamps. */
export function resetComposerTypingGuardRegistry(): void {
  lastKeystrokeByScope.clear()
  scopeListeners.clear()
}

export function getLastComposerKeystrokeAt(scopeKey: string): number | null {
  return lastKeystrokeByScope.get(scopeKey) ?? null
}

/** Returns remaining milliseconds in the 1.5s active-typing window (0 when idle). */
export function composerTypingGuardRemainingMs(scopeKey: string, now: number = Date.now()): number {
  const lastAt = lastKeystrokeByScope.get(scopeKey)
  if (lastAt === undefined) {
    return 0
  }
  const remaining = COMPOSER_TYPING_APPROVAL_GUARD_MS - (now - lastAt)
  return Math.max(remaining, 0)
}

/** Pure check: whether the composer for `scopeKey` received a keystroke within the last 1.5s. */
export function isComposerActivelyTyping(scopeKey: string, now: number = Date.now()): boolean {
  return composerTypingGuardRemainingMs(scopeKey, now) > 0
}

/** Checks whether any composer inside the same chat root as `element` is within the 1.5s typing guard. */
export function isComposerActivelyTypingInRoot(
  element: Element | null,
  now: number = Date.now()
): boolean {
  if (!element) {
    return false
  }
  const root = element.closest(NATIVE_CHAT_ROOT_SELECTOR)
  if (!root) {
    return false
  }
  const composers = root.querySelectorAll<HTMLElement>('[data-native-chat-composer-scope]')
  for (const composer of composers) {
    const scope = composer.getAttribute('data-native-chat-composer-scope')
    if (scope && isComposerActivelyTyping(scope, now)) {
      return true
    }
  }
  return false
}

function subscribeComposerTyping(scopeKey: string, listener: () => void): () => void {
  let set = scopeListeners.get(scopeKey)
  if (!set) {
    set = new Set()
    scopeListeners.set(scopeKey, set)
  }
  set.add(listener)
  return () => {
    set.delete(listener)
    if (set.size === 0) {
      scopeListeners.delete(scopeKey)
    }
  }
}

const DECLINE_OPTION_ID_RE = /(?:^|[_:-])(deny|decline|reject|cancel|no)(?:$|[_:-])/i
const DECLINE_OPTION_LABEL_RE =
  /\b(deny|decline|reject|cancel|don'?t allow|no)\b|拒绝|拒絕|取消|不允许|不允許/i

/** Picks a safe decline/deny option ID when the user explicitly redirects a waiting approval. */
export function findApprovalDeclineOptionId(
  options: readonly Pick<ChatApproval['options'][number], 'label' | 'send'>[]
): string | null {
  for (const option of options) {
    if (DECLINE_OPTION_ID_RE.test(option.send)) {
      return option.send
    }
  }
  for (const option of options) {
    if (DECLINE_OPTION_LABEL_RE.test(option.label)) {
      return option.send
    }
  }
  return null
}

export type ApprovalTypingGuardState = {
  /** True while the approval popped up during active typing and the 1.5s grace window is active. */
  typingGuarded: boolean
  /** True when the user kept a draft after pausing >=1.5s so Enter redirects safely instead of approving. */
  redirectMode: boolean
  /** Keep the composer mounted and interactive while typing or holding a redirect draft. */
  keepComposerOpen: boolean
  /** Manually release the guard (e.g. user clicked "Review approval" button). */
  releaseGuard: () => void
}

/**
 * Prevents newly arriving approval cards from stealing keyboard focus while the user is actively
 * typing in the composer (<1.5s since last keystroke), keeping the composer usable so Enter sends
 * or redirects safely rather than accidentally triggering Approve/Deny.
 */
export function useApprovalTypingGuard(args: {
  scopeKey: string
  approvalPromptKey: string | null
  hasDraft: () => boolean
}): ApprovalTypingGuardState {
  const { scopeKey, approvalPromptKey, hasDraft } = args
  const [phase, setPhase] = useState<'idle' | 'typing' | 'redirect'>('idle')
  const seenPromptRef = useRef<string | null>(null)
  const hasDraftRef = useRef(hasDraft)
  useEffect(() => {
    hasDraftRef.current = hasDraft
  }, [hasDraft])

  useEffect(() => {
    if (!approvalPromptKey) {
      seenPromptRef.current = null
      setPhase('idle')
      return
    }
    const isNewPrompt = seenPromptRef.current !== approvalPromptKey
    seenPromptRef.current = approvalPromptKey

    let timer: number | undefined
    const scheduleRelease = (delayMs: number): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        timer = undefined
        setPhase(hasDraftRef.current() ? 'redirect' : 'idle')
      }, delayMs)
    }

    const initialRemaining = composerTypingGuardRemainingMs(scopeKey)
    if (isNewPrompt && initialRemaining > 0) {
      setPhase('typing')
      scheduleRelease(initialRemaining)
    } else if (isNewPrompt) {
      setPhase('idle')
    }

    const unsubscribe = subscribeComposerTyping(scopeKey, () => {
      const remaining = composerTypingGuardRemainingMs(scopeKey)
      if (remaining > 0) {
        setPhase((current) => (current === 'idle' && !hasDraftRef.current() ? 'idle' : 'typing'))
        scheduleRelease(remaining)
      } else {
        window.clearTimeout(timer)
        timer = undefined
        setPhase((current) =>
          current === 'idle' ? 'idle' : hasDraftRef.current() ? 'redirect' : 'idle'
        )
      }
    })

    return () => {
      unsubscribe()
      window.clearTimeout(timer)
    }
  }, [approvalPromptKey, scopeKey])

  const releaseGuard = useCallback(() => {
    clearComposerKeystroke(scopeKey)
    setPhase('idle')
  }, [scopeKey])

  return {
    typingGuarded: approvalPromptKey !== null && phase === 'typing',
    redirectMode: approvalPromptKey !== null && phase === 'redirect',
    keepComposerOpen: approvalPromptKey !== null && phase !== 'idle',
    releaseGuard
  }
}
