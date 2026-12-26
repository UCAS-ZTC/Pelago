// Bundles Prompt Stash (Ctrl/Cmd+S), Type-to-Focus, Attachment Undo, and one-click Compact Now for NativeChatComposerPane.
import { useCallback, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useNativeChatPromptStash } from '../drafts/use-native-chat-prompt-stash'
import { useNativeChatTypeToFocus } from './focus/use-native-chat-type-to-focus'
import type { NativeChatComposerInput } from './editor/native-chat-composer-input'
import type { NativeChatPromptStashControl } from './controls/NativeChatPromptStashPill'
import type { NativeChatStructuredComposerTransport } from './submit/native-chat-structured-composer-transport'

export function useNativeChatComposerLoopClosure({
  draftScopeKey,
  draft,
  setDraft,
  setCaret,
  rootRef,
  textareaRef,
  disabled,
  inputOwnedByCard,
  editSession,
  launchPrompt,
  isWorking,
  agent,
  structuredTransport
}: {
  draftScopeKey: string
  draft: string
  setDraft: Dispatch<SetStateAction<string>>
  setCaret: Dispatch<SetStateAction<number>>
  rootRef: RefObject<HTMLDivElement | null>
  textareaRef: RefObject<NativeChatComposerInput | null>
  disabled: boolean
  inputOwnedByCard: boolean
  editSession: boolean
  launchPrompt: boolean
  isWorking: boolean
  agent?: string
  structuredTransport?: NativeChatStructuredComposerTransport
}): {
  promptStash: NativeChatPromptStashControl | null
  handleStashToggle: () => boolean
  onCompactNow: (() => Promise<void>) | undefined
  compacting: boolean
  compactDisabled: boolean
} {
  const t = useTranslate()
  const { stashedText, toggleStash, restoreStash, dismissStash } =
    useNativeChatPromptStash(draftScopeKey)
  const [compacting, setCompacting] = useState(false)

  useNativeChatTypeToFocus({
    enabled: !disabled && !inputOwnedByCard && !editSession && !launchPrompt,
    rootRef,
    textareaRef,
    draft,
    setDraft,
    setCaret
  })

  const applyDraft = useCallback(
    (nextText: string) => {
      const input = textareaRef.current
      if (input) {
        input.value = nextText
      }
      setDraft(nextText)
      setCaret(nextText.length)
      input?.focus()
    },
    [setCaret, setDraft, textareaRef]
  )

  const handleStashToggle = useCallback((): boolean => {
    if (disabled || editSession || launchPrompt) {
      return false
    }
    const res = toggleStash(draft)
    if (!res.changed) {
      return false
    }
    applyDraft(res.nextDraft)
    return true
  }, [applyDraft, disabled, draft, editSession, launchPrompt, toggleStash])

  const handleRestoreStash = useCallback(() => {
    const res = restoreStash(draft)
    if (res.changed) {
      applyDraft(res.nextDraft)
    }
  }, [applyDraft, draft, restoreStash])

  const supportsCompact = Boolean(
    structuredTransport &&
      !editSession &&
      !launchPrompt &&
      (structuredTransport.conversationCommands?.includes('compact') || agent === 'pelago-direct')
  )

  const handleCompactNow = useCallback(async () => {
    if (!structuredTransport || compacting) {
      return
    }
    setCompacting(true)
    try {
      const outcome = await structuredTransport.dispatchCommand('/compact')
      if (!outcome.accepted || outcome.error) {
        toast.error(
          outcome.error || t('pelago.composer.compactFailed', 'Could not compact context.')
        )
      } else {
        toast.success(t('pelago.composer.compactTriggered', 'Context compaction started.'))
      }
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t('pelago.composer.compactFailed', 'Could not compact context.')
      )
    } finally {
      setCompacting(false)
    }
  }, [compacting, structuredTransport, t])

  return {
    promptStash:
      !editSession && !launchPrompt && stashedText
        ? { stashedText, onRestore: handleRestoreStash, onDismiss: dismissStash }
        : null,
    handleStashToggle,
    onCompactNow: supportsCompact ? handleCompactNow : undefined,
    compacting,
    compactDisabled: disabled || isWorking || Boolean(structuredTransport?.sendOut)
  }
}
