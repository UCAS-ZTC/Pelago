import { useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import {
  appendToNativeChatComposerDraft,
  readNativeChatComposerDraft
} from '../drafts/native-chat-composer-draft-store'

type TrackedQuestionDraft = {
  scopeKey: string
  promptKey: string
  otherText: string[]
  initialValues?: (string | undefined)[]
  submitted: boolean
}

const activeQuestionDrafts = new Map<string, TrackedQuestionDraft>()

function mapKey(scopeKey: string, promptKey: string): string {
  return `${scopeKey}\0${promptKey}`
}

/**
 * Formats non-empty user-entered custom answers from a question card into clean paragraphs.
 * Skips blank entries and entries identical to untouched prefilled initial values.
 */
export function formatRecoveredQuestionDraft(
  otherText: readonly string[],
  initialValues?: readonly (string | undefined)[]
): string {
  const paragraphs: string[] = []
  for (let i = 0; i < otherText.length; i += 1) {
    const trimmed = (otherText[i] ?? '').trim()
    if (!trimmed) {
      continue
    }
    const initial = (initialValues?.[i] ?? '').trim()
    if (initial && trimmed === initial) {
      continue
    }
    paragraphs.push(trimmed)
  }
  return paragraphs.join('\n\n')
}

/** Merges recovered question text onto existing composer text without clobbering or duplicating it. */
export function mergeRecoveredQuestionDraft(
  existingComposerText: string,
  recoveredText: string
): string {
  const recovered = recoveredText.trim()
  if (!recovered) {
    return existingComposerText
  }
  const existing = existingComposerText.replace(/[ \t\n\r]+$/, '')
  if (!existing) {
    return recovered
  }
  if (existing === recovered || existing.endsWith(`\n\n${recovered}`)) {
    return existingComposerText
  }
  return `${existing}\n\n${recovered}`
}

/** Records user-typed custom text for an open question card so it can be recovered if the card ends. */
export function recordQuestionCardDraft(
  scopeKey: string,
  promptKey: string,
  otherText: readonly string[],
  initialValues?: readonly (string | undefined)[]
): void {
  if (!scopeKey || !promptKey) {
    return
  }
  const key = mapKey(scopeKey, promptKey)
  const existing = activeQuestionDrafts.get(key)
  activeQuestionDrafts.set(key, {
    scopeKey,
    promptKey,
    otherText: [...otherText],
    ...(initialValues ? { initialValues: [...initialValues] } : {}),
    submitted: existing?.submitted === true
  })
}

/** Marks a question card as explicitly answered so its text is not restored back to the composer. */
export function markQuestionCardSubmitted(scopeKey: string, promptKey: string): void {
  if (!scopeKey || !promptKey) {
    return
  }
  const key = mapKey(scopeKey, promptKey)
  const existing = activeQuestionDrafts.get(key)
  if (existing) {
    existing.submitted = true
  } else {
    activeQuestionDrafts.set(key, {
      scopeKey,
      promptKey,
      otherText: [],
      submitted: true
    })
  }
}

/** Removes any tracked draft entry without restoring it (for explicit cleanup or test resets). */
export function clearQuestionCardDraft(scopeKey: string, promptKey: string): void {
  activeQuestionDrafts.delete(mapKey(scopeKey, promptKey))
}

/** Reports whether an active question card draft entry is currently tracked for `(scopeKey, promptKey)`. */
export function hasTrackedQuestionCardDraft(scopeKey: string, promptKey: string): boolean {
  return activeQuestionDrafts.has(mapKey(scopeKey, promptKey))
}

/** Returns total tracked question card draft entries currently held in memory. */
export function trackedQuestionCardDraftCount(): number {
  return activeQuestionDrafts.size
}

/** Test-only helper to clear all tracked question card drafts. */
export function resetQuestionCardDraftRegistry(): void {
  activeQuestionDrafts.clear()
}

/**
 * Consumes a departed question card's draft. If unanswered and containing non-empty custom text,
 * appends it back into the composer's draft store and returns the recovered string.
 */
export function recoverDepartedQuestionCardDraft(
  scopeKey: string,
  promptKey: string,
  options?: { notify?: boolean }
): string | null {
  if (!scopeKey || !promptKey) {
    return null
  }
  const key = mapKey(scopeKey, promptKey)
  const entry = activeQuestionDrafts.get(key)
  activeQuestionDrafts.delete(key)
  if (!entry || entry.submitted) {
    return null
  }
  const recovered = formatRecoveredQuestionDraft(entry.otherText, entry.initialValues)
  if (!recovered) {
    return null
  }
  const current = readNativeChatComposerDraft(scopeKey)
  const merged = mergeRecoveredQuestionDraft(current.text, recovered)
  if (merged !== current.text) {
    appendToNativeChatComposerDraft(scopeKey, { text: recovered }, undefined, undefined, true)
  }
  if (options?.notify !== false) {
    toast.info(
      translate(
        'pelago.uxGuards.questionDraftRestoredNotice',
        'Question ended — your typed answer was restored to the composer.'
      )
    )
  }
  return recovered
}

/**
 * Watches the active question prompt key for a chat scope. Whenever a question expires, cancels,
 * or is superseded (its prompt key transitions away while mounted), any non-empty unanswered
 * custom text typed into that question card is automatically restored into the composer.
 */
export function useNativeChatQuestionDraftRecovery(args: {
  draftScopeKey: string
  activeQuestionKey: string | null
  onRecovered?: (recoveredText: string) => void
}): void {
  const { draftScopeKey, activeQuestionKey, onRecovered } = args
  const prevRef = useRef<{ scopeKey: string; questionKey: string | null }>({
    scopeKey: draftScopeKey,
    questionKey: activeQuestionKey
  })
  const onRecoveredRef = useRef(onRecovered)
  useEffect(() => {
    onRecoveredRef.current = onRecovered
  }, [onRecovered])

  useEffect(() => {
    const prev = prevRef.current
    prevRef.current = { scopeKey: draftScopeKey, questionKey: activeQuestionKey }
    if (prev.questionKey === null) {
      return
    }
    if (prev.scopeKey !== draftScopeKey) {
      // Chat switch: drop the previous scope's tracked draft instead of leaking it in memory.
      clearQuestionCardDraft(prev.scopeKey, prev.questionKey)
      return
    }
    // Same chat scope and question departed: restore non-empty unanswered text to the composer.
    if (prev.questionKey !== activeQuestionKey) {
      const recovered = recoverDepartedQuestionCardDraft(draftScopeKey, prev.questionKey)
      if (recovered) {
        onRecoveredRef.current?.(recovered)
      }
    }
  }, [draftScopeKey, activeQuestionKey])

  useEffect(() => {
    return () => {
      const current = prevRef.current
      if (current.questionKey !== null) {
        clearQuestionCardDraft(current.scopeKey, current.questionKey)
      }
    }
  }, [])
}
