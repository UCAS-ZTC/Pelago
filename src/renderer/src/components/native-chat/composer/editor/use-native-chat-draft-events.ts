import { useCallback } from 'react'
import type { NativeChatComposerInput } from './native-chat-composer-input'
import { recordComposerKeystroke } from '../../prompts/native-chat-typing-approval-guard'

export function useNativeChatDraftEvents({
  draftScopeKey,
  setDraft,
  setCaret,
  setActiveSuggestion,
  handleDraftOrCaretChange,
  flushDraftAppends,
  flushPendingAttachments,
  draft
}: {
  draftScopeKey?: string
  draft: string
  setDraft: (text: string) => void
  setCaret: (caret: number) => void
  setActiveSuggestion: (index: number) => void
  handleDraftOrCaretChange: (text: string, caret: number) => void
  flushDraftAppends: () => void
  flushPendingAttachments: () => void
}) {
  const onDraftChange = useCallback(
    (value: string, element: NativeChatComposerInput) => {
      if (draftScopeKey && value !== draft) {
        recordComposerKeystroke(draftScopeKey)
      }
      const caret = element.selectionStart ?? value.length
      setDraft(value)
      setCaret(caret)
      handleDraftOrCaretChange(value, caret)
      setActiveSuggestion(0)
    },
    [draft, draftScopeKey, setDraft, setCaret, handleDraftOrCaretChange, setActiveSuggestion]
  )
  return {
    onDraftChange,
    // The pointer moving onto an `@` row gives it the one highlight.
    onHoverMentionOption: setActiveSuggestion,
    onTextareaSelect: (element: NativeChatComposerInput) => {
      const caret = element.selectionStart ?? element.value.length
      setCaret(caret)
      handleDraftOrCaretChange(element.value, caret)
      setActiveSuggestion(0)
    },
    onImeSettled: (element: NativeChatComposerInput) => {
      if (element.value !== draft) {
        onDraftChange(element.value, element)
      }
      flushDraftAppends()
      flushPendingAttachments()
    }
  }
}
