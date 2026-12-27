// Bundles Prompt Stash (Ctrl/Cmd+S), Type-to-Focus, Attachment Undo, and one-click Compact Now for NativeChatComposerPane.
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction
} from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useNativeChatPromptStash } from '../drafts/use-native-chat-prompt-stash'
import { useNativeChatTypeToFocus } from './focus/use-native-chat-type-to-focus'
import type { NativeChatComposerInput } from './editor/native-chat-composer-input'
import type { NativeChatPromptStashControl } from './controls/NativeChatPromptStashPill'
import {
  detectCompactionSettlement,
  formatCompactionResultToast,
  maxLiveJournalSequence
} from './native-chat-compaction-feedback'
import type { NativeChatStructuredComposerTransport } from './submit/native-chat-structured-composer-transport'

const MANUAL_COMPACTION_TIMEOUT_MS = 60_000

type PendingManualCompaction = {
  runId: number
  sessionId: string
  baselineSeq: number
  toastId: string | number
  timer: ReturnType<typeof setTimeout>
}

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
  const pendingCompactionRef = useRef<PendingManualCompaction | null>(null)
  const runCounterRef = useRef(0)
  const activeSessionId = structuredTransport?.sessionId ?? null
  const liveJournalItems = structuredTransport?.liveJournalItems
  const contextUsage = structuredTransport?.contextUsage

  const clearPendingCompaction = useCallback((dismissToast: boolean) => {
    const pending = pendingCompactionRef.current
    if (!pending) {
      return
    }
    clearTimeout(pending.timer)
    pendingCompactionRef.current = null
    if (dismissToast) {
      toast.dismiss(pending.toastId)
    }
    setCompacting(false)
  }, [])

  // Drop pending compaction watcher cleanly on session switch so toasts never leak across sessions.
  useEffect(() => {
    if (pendingCompactionRef.current && pendingCompactionRef.current.sessionId !== activeSessionId) {
      clearPendingCompaction(true)
    }
  }, [activeSessionId, clearPendingCompaction])

  // Clean up timer & loading toast on unmount.
  useEffect(() => () => clearPendingCompaction(true), [clearPendingCompaction])

  // Observe live journal settlement across Pelago Direct and external harnesses (Claude, Codex, ACP, OpenCode, Pi).
  useEffect(() => {
    const pending = pendingCompactionRef.current
    if (!pending || pending.sessionId !== activeSessionId || !liveJournalItems) {
      return
    }
    const settlement = detectCompactionSettlement(liveJournalItems, pending.baselineSeq)
    if (!settlement) {
      return
    }
    const { toastId } = pending
    clearPendingCompaction(false)
    const feedback = formatCompactionResultToast(settlement, contextUsage, t)
    if (feedback.variant === 'success') {
      toast.success(feedback.message, { id: toastId })
    } else if (feedback.variant === 'info') {
      toast.info(feedback.message, { id: toastId })
    } else {
      toast.error(feedback.message, { id: toastId })
    }
  }, [activeSessionId, clearPendingCompaction, compacting, contextUsage, liveJournalItems, t])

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
    if (!structuredTransport || compacting || pendingCompactionRef.current) {
      return
    }
    const runId = ++runCounterRef.current
    const sessionId = structuredTransport.sessionId
    const baselineSeq = maxLiveJournalSequence(structuredTransport.liveJournalItems)
    const toastId = toast.loading(t('pelago.composer.compactInProgress', 'Compacting context…'))
    const timer = setTimeout(() => {
      if (pendingCompactionRef.current?.runId === runId) {
        clearPendingCompaction(false)
        toast.info(
          t(
            'pelago.composer.compactStillRunning',
            'Context compaction is still running — check the chat timeline for the final result.'
          ),
          { id: toastId }
        )
      }
    }, MANUAL_COMPACTION_TIMEOUT_MS)
    pendingCompactionRef.current = { runId, sessionId, baselineSeq, toastId, timer }
    setCompacting(true)
    try {
      const outcome = await structuredTransport.dispatchCommand('/compact')
      if (pendingCompactionRef.current?.runId !== runId) {
        return
      }
      if (!outcome.accepted || outcome.error) {
        clearPendingCompaction(false)
        toast.error(
          outcome.error || t('pelago.composer.compactFailed', 'Could not compact context.'),
          { id: toastId }
        )
        return
      }
      if (structuredTransport.liveJournalItems === undefined) {
        clearPendingCompaction(false)
        toast.success(t('pelago.composer.compactTriggered', 'Context compaction started.'), {
          id: toastId
        })
      }
    } catch (error) {
      if (pendingCompactionRef.current?.runId !== runId) {
        return
      }
      clearPendingCompaction(false)
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t('pelago.composer.compactFailed', 'Could not compact context.'),
        { id: toastId }
      )
    }
  }, [clearPendingCompaction, compacting, structuredTransport, t])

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
