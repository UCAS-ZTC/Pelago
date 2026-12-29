// A sentence shown in one chat's empty message box: how to say what the owner came to say. It goes with the first
// words typed.
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { appendNativeChatDraftCache } from '../../drafts/native-chat-draft-views'

const hints = new Map<string, string>()
const listeners = new Set<() => void>()

export function setNativeChatComposerHint(scopeKey: string, hint: string | null): void {
  if (hint) {
    hints.set(scopeKey, hint)
  } else if (!hints.delete(scopeKey)) {
    return
  }
  listeners.forEach((listener) => listener())
}

/** What stands in a chat's box when it is opened for something: a text, or how to put it. */
export function prefillNativeChatBox(
  scopeKey: string,
  { draft, hint }: { draft?: string; hint?: string }
): void {
  if (draft) {
    appendNativeChatDraftCache(scopeKey, draft)
  }
  setNativeChatComposerHint(scopeKey, hint ?? null)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useNativeChatComposerHint(scopeKey: string, draft: string): string | undefined {
  const hint = useSyncExternalStore(
    subscribe,
    useCallback(() => hints.get(scopeKey), [scopeKey])
  )
  useEffect(() => {
    if (draft !== '') {
      setNativeChatComposerHint(scopeKey, null)
    }
  }, [draft, scopeKey])
  return hint
}
