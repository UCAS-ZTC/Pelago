import { useContext } from 'react'
import { NativeChatInSubagentSheet } from '../../subagents/native-chat-subagent-sheet-context'
import { cn } from '@/lib/class-names'
import { quietBotAnswer } from '../../../../../../shared/bot-quiet-result'
import { withoutResultBlock } from '../../../../../../shared/ztc-events/ztc-result-block'
import { useNativeChatBotAnswers } from './native-chat-bot-answer-context'
import { nativeChatAgentRowWords } from './native-chat-message-row-words'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { isFoldableSettledCommandTaskBlock } from '../../../../../../shared/native-chat/input/task-lists/native-chat-background-task-row'
import type { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import type { MessageRowProps } from './NativeChatMessageRow'
import { withLegacyNativeChatIdeasAsList } from '../../../../../../shared/native-chat/visuals/native-chat-visual-directive'
import { NativeChatPacedMarkdown } from '../../markdown/NativeChatPacedMarkdown'
import { NATIVE_CHAT_QUOTE_SOURCE_PROPS } from '../../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import { NativeChatToolRun } from '../../tools/runs/NativeChatToolRun'
import {
  NativeChatCodeBlock,
  NativeChatPlainCodeBlock
} from '../../markdown/code/NativeChatCodeBlock'
import { NativeChatAgentControls } from '../actions/NativeChatAgentControls'
import { NativeChatImageAttachments } from '../../media/images/NativeChatImageAttachments'
import { NativeChatForkAction } from '../actions/NativeChatForkAction'
import type { useNativeChatWorkRun } from '../../tools/runs/use-native-chat-work-run'
import { useTranslate } from '@/i18n/use-translate'
import { NativeChatGalleryMessageContext } from '../../media/images/gallery/native-chat-image-gallery-context'
import { NativeChatColleagueOriginChip } from './NativeChatColleagueQuoteBlock'
import { NativeChatColleagueThreadSection } from './NativeChatColleagueThreadSection'
import {
  formatColleagueMergedCopyText,
  formatColleagueMergedSpeechText
} from './native-chat-colleague-copy-text'

function messageIsStreaming(
  message: NativeChatMessage,
  working: boolean | undefined,
  trailing: boolean | undefined
): boolean {
  return (
    message.role === 'assistant' &&
    working === true &&
    trailing === true &&
    message.blocks.at(-1)?.type === 'text'
  )
}

export function NativeChatAssistantMessageRow({
  props,
  content,
  run,
  rowRef,
  scrollToTop
}: {
  props: MessageRowProps
  content: ReturnType<typeof deriveNativeChatRowContent>
  run: ReturnType<typeof useNativeChatWorkRun>
  rowRef: React.RefObject<HTMLDivElement | null>
  scrollToTop: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const {
    message,
    activeTurnIsWorking,
    trailingRun,
    continuesTurn = false,
    endsResponse,
    latestResponse = true,
    actionsHang = false,
    runtimeContext,
    fork,
    colleagueThread,
    colleagueOriginLink,
    turnExpanded,
    onJumpToMessage
  } = props
  const { prose, hasImages } = content
  const toolRun = toolRunProps(props, content, run)
  const isSystem = message.role === 'system'
  // The same words slot construction chooses the turn's action holder by; Copy needs them.
  const words = nativeChatAgentRowWords(message, t)
  const lastContinuation = colleagueThread?.entries.findLast(
    (entry) => entry.kind === 'continuation' && entry.continuation.timestamp !== null
  )
  const controlsTimestamp =
    lastContinuation?.kind === 'continuation'
      ? lastContinuation.continuation.timestamp
      : message.timestamp
  const streaming = messageIsStreaming(message, activeTurnIsWorking, trailingRun)
  const inBotChat = useNativeChatBotAnswers()
  const quiet = quietBotAnswer(words, {
    botAnswer: inBotChat && message.role === 'assistant',
    streaming,
    inAutomationTurn: props.inAutomationTurn === true,
    inActingTurn: props.inActingTurn === true
  })
  const ownWords = colleagueThread && quiet.quiet ? '' : words
  const copyMarkdown = formatColleagueMergedCopyText(ownWords, colleagueThread, t)
  const speechMarkdown = formatColleagueMergedSpeechText(ownWords, colleagueThread, t)
  const shownWords = withLegacyNativeChatIdeasAsList(
    inBotChat ? withoutResultBlock(quiet.words) : quiet.words
  )
  // Hide controls on system asides and the still-working frontier, where more content may arrive. In
  // a turn they belong to its holder, which may draw only images when folding hid its words.
  // A subagent's sheet is read-only history: its rows offer no turn actions.
  const inSheet = useContext(NativeChatInSubagentSheet)
  const hasMergedContent =
    colleagueThread !== undefined &&
    (colleagueThread.entries.length > 0 || colleagueThread.pending.length > 0)
  const showControls =
    !isSystem &&
    !inSheet &&
    (endsResponse ?? ((words.length > 0 || hasMergedContent) && !continuesTurn)) &&
    (words.length > 0 || hasImages || copyMarkdown.length > 0) &&
    activeTurnIsWorking !== true

  return (
    <div
      ref={rowRef}
      // The context menu offers Copy message only where the row's controls offer Copy.
      data-native-chat-message-id={showControls && copyMarkdown.length > 0 ? message.id : undefined}
      data-native-chat-message-tone={isSystem ? 'faint' : undefined}
      className={cn(
        'group relative max-w-full select-text text-sm leading-relaxed text-chat-foreground',
        isSystem && 'text-xs text-chat-foreground-faint'
      )}
    >
      {colleagueOriginLink ? (
        <NativeChatColleagueOriginChip link={colleagueOriginLink} onJump={onJumpToMessage} />
      ) : null}
      <NativeChatImageAttachments
        blocks={prose}
        runtimeContext={runtimeContext}
        enablePreview={runtimeContext !== undefined}
      />
      {shownWords ? (
        <NativeChatPacedMarkdown
          rowKey={message.id}
          data-native-chat-find-entry={isSystem ? undefined : message.id}
          savedRevision={message.journalRevision}
          content={shownWords}
          variant="document"
          className="text-sm"
          renderCodeBlock={isSystem ? NativeChatPlainCodeBlock : NativeChatCodeBlock}
          linkifyFilePaths
          shortenAbsoluteFileLinks={isSystem ? false : undefined}
          {...(isSystem ? {} : NATIVE_CHAT_QUOTE_SOURCE_PROPS)}
          visualMessageId={message.role === 'assistant' ? message.id : undefined}
          // Only the live turn’s prose frontier can be mid-sentence; structured rows have no per-row streaming flag.
          streaming={streaming}
        />
      ) : null}
      {/* What a colleague answered, or is still asked, stands right below: there is something to report. */}
      {quiet.nothingToReport && !colleagueThread ? (
        <p className="text-xs text-chat-foreground-faint">
          {t('bots.chat.nothingToReport', 'Nothing to report')}
        </p>
      ) : null}
      {/* Tool runs rebuild and reorder their images as reads finish. */}
      {toolRun ? (
        <NativeChatGalleryMessageContext value={null}>
          <NativeChatToolRun {...toolRun} />
        </NativeChatGalleryMessageContext>
      ) : null}
      {colleagueThread ? (
        <NativeChatColleagueThreadSection
          thread={colleagueThread}
          turnExpanded={turnExpanded === true}
          expandSignal={props.expandSignal}
          runtimeContext={runtimeContext}
          onScrollMessageToTop={props.onScrollMessageToTop}
          onOpenSubagent={props.onOpenSubagent}
        />
      ) : null}
      {showControls ? (
        <NativeChatAgentControls
          markdown={copyMarkdown}
          speechText={speechMarkdown}
          timestamp={controlsTimestamp}
          attribution={
            message.role === 'assistant' && (message.provider || message.model)
              ? {
                  provider: message.provider,
                  model: message.model,
                  routing: message.pelagoRouting
                }
              : undefined
          }
          onScrollToTop={scrollToTop}
          action={fork ? <NativeChatForkAction itemId={message.id} fork={fork} /> : null}
          className={cn(
            'max-w-full select-none',
            !latestResponse &&
              fork?.pendingItemId !== message.id &&
              'transition-opacity can-hover:pointer-events-none can-hover:opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100',
            // They hang into the gap below only above the next turn's opening row. Never in a
            // section, which keeps them inside its border.
            actionsHang && '-mb-1'
          )}
        />
      ) : null}
    </div>
  )
}

function toolRunProps(
  props: MessageRowProps,
  content: ReturnType<typeof deriveNativeChatRowContent>,
  run: ReturnType<typeof useNativeChatWorkRun>
): React.ComponentProps<typeof NativeChatToolRun> | null {
  const visibleTools = props.foldedTools === true ? [] : (run?.blocks ?? content.tools)
  const visibleBackgroundTasks =
    props.foldedTools === true
      ? content.backgroundTasks.filter((task) => !isFoldableSettledCommandTaskBlock(task))
      : content.backgroundTasks
  if (
    visibleTools.length === 0 &&
    content.subagentGroups.length === 0 &&
    visibleBackgroundTasks.length === 0
  ) {
    return null
  }
  return {
    blocks: visibleTools,
    previousTodoWrite: props.previousTodoWrite,
    previousUpdatePlan: props.previousUpdatePlan,
    revealedDiff: props.foldedTools === true ? undefined : run ? run.revealedDiff : props.revealedDiff,
    onRevealDiff: props.onScrollMessageToTop,
    subagentGroups: content.subagentGroups,
    onOpenSubagent: props.onOpenSubagent,
    backgroundTasks: visibleBackgroundTasks,
    followsProse: content.markdown.length > 0 || content.hasImages,
    expandSignal: props.expandSignal,
    activeTurnIsWorking: props.activeTurnIsWorking,
    trailing: props.trailingRun,
    disclosureId: props.message.id,
    asides: props.foldedTools === true ? undefined : run?.asides,
    runtimeContext: props.runtimeContext
  }
}
