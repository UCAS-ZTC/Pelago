import { useNativeChatComposerEditSession } from '../queue/editing/use-native-chat-composer-edit-session'
import { useNativeChatComposerNotice } from './controls/use-native-chat-composer-notice'
import { useNativeChatMobileHoldNotice } from '../host-access/use-native-chat-mobile-hold-notice'
import { forwardRef, useCallback, useMemo, useRef } from 'react'
import { useNativeChatComposerCaret } from './editor/use-native-chat-composer-caret'
import { useNativeChatComposerInterrupt } from './submit/use-native-chat-composer-interrupt'
import { useNativeChatContextUsageSummary } from '../usage/use-native-chat-context-usage-summary'
import { useNativeChatDraft } from '../drafts/use-native-chat-draft'
import { useNativeChatDraftEvents } from './editor/use-native-chat-draft-events'
import { useNativeChatComposerRecall } from '../drafts/use-native-chat-composer-recall'
import { useNativeChatLaunchDraftAdoption } from '../drafts/use-native-chat-launch-draft-adoption'
import { useNativeChatComposerMentions } from '../native-chat-composer-room'
import { useNativeChatRoomSend } from '../native-chat-room-send'
import { NativeChatComposerRoomProvider } from '../NativeChatComposerRoomProvider'
import { NativeChatComposerDetails } from './controls/NativeChatComposerDetails'
import { NativeChatComposerField } from './editor/NativeChatComposerField'
import { useNativeChatComposerMedia } from './use-native-chat-composer-media'
import { useNativeChatComposerLoopClosure } from './use-native-chat-composer-loop-closure'
import { nativeChatComposerSendState } from './submit/native-chat-composer-send-state'
import { useNativeChatSteerChordPreview } from './controls/use-native-chat-steer-chord-preview'
import { useNativeChatComposerHandle } from './editor/use-native-chat-composer-handle'
import { useNativeChatComposerKeyDown } from './editor/use-native-chat-composer-keydown'
import { useNativeChatSendLifecycle } from '../session/terminal/send/use-native-chat-send-lifecycle'
import { useNativeChatComposerSessionOptions } from './controls/use-native-chat-composer-session-options'
import { useNativeChatBlindReview } from './controls/use-native-chat-blind-review'
import {
  useNativeChatDictation,
  nativeChatDictationFieldProps
} from './editor/use-native-chat-dictation'
import { useNativeChatPtyComposerSend } from './submit/use-native-chat-pty-composer-send'
import { useNativeChatStructuredComposerSend } from './submit/use-native-chat-structured-composer-send'
import { useImeEnterGestureOwnership } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { useNativeChatComposerAppMenuSelection } from './focus/use-native-chat-composer-app-menu-selection'
import { useNativeChatComposerSubmit } from './submit/use-native-chat-composer-submit'
import { useNativeChatComposerCommandPicker } from './pickers/use-native-chat-composer-command-picker'
import { useNativeChatEmployeeHere } from '../secrets/use-native-chat-employee-here'
import {
  useNativeChatGuardedSend,
  useNativeChatKeptSecrets
} from '../secrets/use-native-chat-kept-secrets'
import type * as C from './native-chat-composer-types'

type ComposerHandle = C.NativeChatComposerHandle

/** Send through the chat’s structured transport or verified PTY route, with agent-aware autocomplete and image handling. */
export const NativeChatComposerPane = forwardRef<ComposerHandle, C.NativeChatComposerProps>(
  function NativeChatComposerPane(
    {
      terminalTabId,
      room,
      editSession,
      paneKey,
      draftScopeKey = paneKey,
      targetPtyId,
      agent,
      canSend = true,
      unavailableHint,
      isWorking = false,
      isStopping = false,
      afterStop,
      onStop,
      escapeStops = true,
      onOptimisticSend,
      optimisticSendOutcome,
      onOptimisticSendCanceled,
      onSlashCommand,
      onSubmitted,
      onBeforeSend,
      answerCommandLocally,
      onSwitchToTerminal,
      launchSeed,
      structuredTransport,
      steerHead,
      recallSource,
      inputOwnedByCard = false,
      notices: chatNotices,
      workspacePending: pending = false,
      launchPrompt
    },
    ref
  ): React.JSX.Element {
    // Own drafts and attachments by pane/conversation so reconnect PTY replacement and UI mode changes cannot discard unsent input.
    const imeEnterGesture = useImeEnterGestureOwnership()
    const { draft, setDraft, flushDraftAppends } = useNativeChatDraft(
      draftScopeKey,
      imeEnterGesture.isComposing
    )
    const { caret, setCaret, activeSuggestion, setActiveSuggestion } = useNativeChatComposerCaret(
      draftScopeKey,
      draft.length
    )
    useNativeChatLaunchDraftAdoption({
      terminalTabId,
      agent,
      launchSeed,
      draft,
      setDraft,
      setCaret
    })
    const { notices, setNotice } = useNativeChatComposerNotice(
      chatNotices,
      useNativeChatMobileHoldNotice(structuredTransport ? null : targetPtyId, canSend),
      draftScopeKey
    )
    const { textareaRef } = useNativeChatComposerAppMenuSelection(imeEnterGesture.isComposing)
    const secrets = useNativeChatKeptSecrets({
      scopeKey: draftScopeKey,
      enabled: useNativeChatEmployeeHere(terminalTabId, structuredTransport),
      draft,
      textareaRef
    })
    const recall = useNativeChatComposerRecall({
      draft,
      source: recallSource,
      inputRef: textareaRef,
      scopeKey: draftScopeKey
    })
    const { cancelPendingSends, trackPendingSend } = useNativeChatSendLifecycle(
      terminalTabId,
      targetPtyId,
      onOptimisticSendCanceled,
      { inputOwnedByCard, onPendingSendRetired: optimisticSendOutcome?.reject }
    )

    // Why inputOwnedByCard: the hidden field can still hold keyboard focus for a frame.
    const [hasPty, disabled] = structuredTransport
      ? [true, !canSend || unavailableHint !== undefined]
      : [targetPtyId !== null, targetPtyId === null || !canSend || inputOwnedByCard]
    const attachDisabled =
      disabled ||
      (structuredTransport?.runtime === 'remote' && structuredTransport.sessionPending === true)

    const { picker, orcaCommands, sideChat } = useNativeChatComposerCommandPicker({
      mode: editSession ? 'edit' : launchPrompt || pending ? 'launch' : undefined,
      agent,
      terminalTabId,
      draftScopeKey: paneKey,
      draft,
      caret,
      recalledFromHistory: recall.active,
      disabled,
      isComposing: imeEnterGesture.isComposing,
      room,
      structuredTransport,
      editor: { textareaRef, setDraft, setCaret, setActiveSuggestion },
      setNotice
    })
    const { classifySend, clearSkillOrigin, completeItem, dismiss, handleDraftOrCaretChange } =
      picker
    const mentions = useNativeChatComposerMentions(room, draft, picker, {
      terminalTabId,
      structuredWorktreeId: structuredTransport?.worktreeId,
      caret,
      notices
    })

    const resolveTarget = useCallback(
      () => (targetPtyId ? { ptyId: targetPtyId } : null),
      [targetPtyId]
    )

    const { attachments, fileDrops, targetKey } = useNativeChatComposerMedia({
      paneKey,
      draftScopeKey,
      targetPtyId,
      structuredTransport,
      terminalTabId,
      caret,
      disabled,
      isComposing: imeEnterGesture.isComposing,
      resolveTarget,
      textareaRef,
      setCaret,
      setDraft,
      setNotice
    })
    const { imageAttachments, clearImageAttachments } = attachments

    const localHandle = useRef<C.NativeChatComposerHandle>(null)
    const root = useRef<HTMLDivElement>(null)
    const handlePasteEvent = useNativeChatComposerHandle(localHandle, {
      resend: (text, imagePaths) => !structuredTransport && sendPty({ text, imagePaths }),
      attachmentScopeKey: draftScopeKey,
      textareaRef,
      isComposing: imeEnterGesture.isComposing,
      caret,
      setDraft,
      setCaret,
      setActiveSuggestion,
      targetKey,
      agent,
      disabled,
      resolveAttachmentOwner: fileDrops.resolveAttachmentOwner,
      attachCopiedFiles: fileDrops.attachExternalPaths,
      captureCopiedFiles: fileDrops.captureCopiedFiles,
      captureExternalPaths: fileDrops.captureExternalPaths,
      beginPendingImageAttachment: attachments.beginPendingImageAttachment,
      // Settles into the scope cache, which outlives a composer a prompt card unmounted.
      resolvePendingImageAttachment: attachments.pendingChips.resolve,
      revealPendingImageAttachment: attachments.revealPendingImageAttachment,
      dropPendingImageAttachment: attachments.dropPendingImageAttachment,
      insertPasteThrough: secrets.insertPaste,
      pastedTextEditor: structuredTransport ? attachments.scopeEditor : null,
      setNotice
    })

    const dictation = useNativeChatDictation(textareaRef, disabled)
    // What option commands and PTY sends share to reach, and read, the agent's input line.
    const ptyCommandTarget = {
      agent,
      disabled,
      resolveTarget,
      onSlashCommand,
      onSubmitted,
      readTerminalDraft: launchSeed?.readTerminalDraft
    }
    const sessionOptions = useNativeChatComposerSessionOptions({
      ...ptyCommandTarget,
      terminalTabId,
      targetPtyId,
      onSwitchToTerminal,
      paneKey,
      structuredTransport
    })
    const contextUsageSummary = useNativeChatContextUsageSummary(structuredTransport)
    const blindReview = useNativeChatBlindReview({
      scopeKey: draftScopeKey,
      sessionId: structuredTransport?.sessionId ?? null,
      terminalId: targetPtyId,
      sessionOptionsSurface: sessionOptions.surface
    })

    const sendStructured = useNativeChatRoomSend(
      useNativeChatStructuredComposerSend({
        agent,
        draftScopeKey,
        imageAttachments,
        structuredTransport,
        isComposing: imeEnterGesture.isComposing,
        clearSkillOrigin,
        setDraft,
        setCaret
      })
    )

    const ptyCommandRouting = {
      ...ptyCommandTarget,
      ...sessionOptions.ptyCommandRouting,
      answerCommandLocally,
      trackPendingSend,
      setDraft,
      setCaret,
      clearSkillOrigin,
      clearImageAttachments,
      setNotice
    }
    const sendPty = useNativeChatPtyComposerSend({
      draftScopeKey,
      ...ptyCommandRouting,
      draft,
      imageAttachments,
      launchDraft: launchSeed?.launchDraft,
      launchDraftResolved: launchSeed?.launchDraftResolved === true,
      classifySend,
      onOptimisticSend,
      optimisticSendOutcome,
      terminalTabId
    })
    const { goalMode, ...submission } = useNativeChatComposerSubmit({
      agent,
      textareaRef,
      structuredTransport,
      draftScopeKey,
      draft,
      caret,
      imageAttachments,
      disabled,
      held: mentions.sendHeld,
      isWorking: !editSession && isWorking,
      onBeforeSend,
      sendPty,
      sendStructured,
      submitEmpty: launchPrompt?.onEmptySubmit,
      orcaCommands: pending || launchPrompt ? undefined : orcaCommands,
      setDraft,
      setCaret
    })

    const guardedSend = useNativeChatGuardedSend(
      secrets,
      draftScopeKey,
      draft,
      editSession ? editSession.save : submission.send
    )
    const guardedEdit = useMemo(
      () => editSession && { ...editSession, save: () => guardedSend() },
      [editSession, guardedSend]
    )

    const { sendHeld, ...sendButton } = nativeChatComposerSendState({
      agent,
      draft,
      messageDelivery: submission.messageDelivery,
      imageAttachments,
      pastedTextSaving: attachments.pastedTextSaving,
      disabled,
      structuredTransport,
      editSession,
      isWorking,
      canStop: hasPty && onStop !== undefined,
      orcaCommand: !pending && !launchPrompt && orcaCommands.matchesDraft(draft),
      goalMode: goalMode.active,
      mentionHold: mentions.sendHeld
    })

    const { send, chooseEditItem, fieldOverrides, dispatchPickerCommand } =
      useNativeChatComposerEditSession({
        editSession: guardedEdit,
        root,
        handle: localHandle,
        ref,
        draftScopeKey,
        agent,
        disabled,
        sendHeld,
        ...picker,
        structuredTransport,
        sendStructured,
        ptyCommandRouting: { ...ptyCommandRouting, setActiveSuggestion },
        setNotice,
        sendMessage: guardedSend
      })

    const interrupt = useNativeChatComposerInterrupt({
      inert: inputOwnedByCard,
      cancelPendingSends,
      isWorking,
      onStop,
      resolveTarget
    })

    const loopClosure = useNativeChatComposerLoopClosure({
      draftScopeKey,
      draft,
      setDraft,
      setCaret,
      rootRef: root,
      textareaRef,
      disabled,
      inputOwnedByCard,
      editSession: Boolean(editSession),
      launchPrompt: Boolean(launchPrompt),
      isWorking,
      agent,
      structuredTransport
    })

    const handleKeyDown = useNativeChatComposerKeyDown({
      autocomplete: mentions.autocomplete,
      mentionFiles: mentions.mentionFiles,
      completeMention: mentions.chooseMention,
      mentionKey: mentions.handleKey,
      activeSuggestion,
      draft,
      recall: editSession ? undefined : recall.recall,
      isComposing: imeEnterGesture.isComposing,
      completePickerItem: editSession ? chooseEditItem : goalMode.interceptPick(completeItem),
      dispatchPickerCommand: editSession
        ? chooseEditItem
        : goalMode.interceptPick(orcaCommands.interceptPick(dispatchPickerCommand)),
      dismissPicker: dismiss,
      interrupt: editSession?.cancel ?? (escapeStops ? interrupt : undefined),
      send,
      hasAttachments: imageAttachments.length > 0,
      ...(!editSession && steerHead ? { steerHead } : {}),
      chordSteersHead: sendButton.chordSteersHead,
      onStashDraft: loopClosure.handleStashToggle,
      onUndoRemoveAttachment: attachments.undoRemoveImageAttachment,
      setActiveSuggestion: picker.navigateSuggestion,
      setDraft,
      setCaret
    })

    const steerChord = useNativeChatSteerChordPreview(
      root,
      sendButton,
      steerHead,
      send,
      mentions.autocomplete.mode !== 'none'
    )

    const draftEvents = useNativeChatDraftEvents({
      draftScopeKey,
      draft,
      setDraft,
      setCaret,
      setActiveSuggestion,
      handleDraftOrCaretChange,
      flushDraftAppends,
      flushPendingAttachments: attachments.flushPendingAttachments
    })

    const workspaceFooter =
      editSession || launchPrompt ? undefined : (
        <NativeChatComposerDetails
          {...{ terminalTabId, structuredTransport, isWorking, draftScopeKey }}
        />
      )
    return (
      <div ref={root} data-native-chat-composer-scope={draftScopeKey}>
        <NativeChatComposerRoomProvider mentions={mentions}>
          <NativeChatComposerField
            draftScopeKey={draftScopeKey}
            positionTarget={editSession ? undefined : terminalTabId}
            textareaRef={textareaRef}
            sideChat={sideChat}
            draft={draft}
            disabled={disabled}
            hasPty={hasPty}
            canSend={canSend}
            placeholderHint={unavailableHint}
            idleHint={afterStop ? undefined : mentions.hint}
            autocomplete={mentions.autocomplete}
            mentionFiles={mentions.listed}
            activeSuggestion={mentions.activeIndex ?? activeSuggestion}
            notices={secrets.notice ? [...mentions.notices, secrets.notice] : mentions.notices}
            imageAttachments={imageAttachments}
            numberImages={Boolean(structuredTransport)}
            attachmentEnvironmentId={structuredTransport?.runtimeEnvironmentId ?? undefined}
            {...sendButton}
            isWorking={isWorking}
            lastTransitionReason={structuredTransport?.lastTransitionReason}
            isStopping={isStopping}
            afterStop={afterStop}
            attachDisabled={attachDisabled}
            {...nativeChatDictationFieldProps(dictation)}
            imeEnterGesture={imeEnterGesture}
            {...draftEvents}
            onKeyDown={handleKeyDown}
            onPaste={handlePasteEvent}
            pickerListboxId={picker.listboxId}
            onChoosePickerItem={goalMode.interceptPick(orcaCommands.interceptPick(completeItem))}
            goalMode={goalMode}
            onRetrySkills={picker.retrySkills}
            onChooseMentionFile={mentions.chooseMention}
            onRemoveImageAttachment={attachments.removeImageAttachment}
            onRetryImageAttachment={attachments.retryImageAttachment}
            onAttach={fileDrops.pickAttachments}
            onSend={send}
            steerPreview={steerChord.preview}
            onSteerPreview={steerChord.runPreview}
            onStop={interrupt}
            sessionOptionsSurface={sessionOptions.surface}
            sessionOptionsSnapshot={sessionOptions.snapshot}
            blindReviewEnabled={blindReview.enabled}
            onToggleBlindReview={blindReview.onToggle}
            contextUsage={contextUsageSummary}
            onCompactNow={loopClosure.onCompactNow}
            compacting={loopClosure.compacting}
            compactDisabled={loopClosure.compactDisabled}
            promptStash={loopClosure.promptStash}
            sessionOptionsPickerRequest={structuredTransport?.optionPickerRequest ?? null}
            harnessSwitch={structuredTransport?.harnessSwitch ?? null}
            agent={agent}
            launchPrompt={launchPrompt}
            workspaceFooter={workspaceFooter}
            {...fieldOverrides}
          />
        </NativeChatComposerRoomProvider>
      </div>
    )
  }
)
