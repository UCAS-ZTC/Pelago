// Renders attached colleague quote blocks, waiting/canceled lines, and inline continuations inside
// the originating assistant message bubble. Quotes remain memoized while a continuation streams.
import { Fragment, memo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { agentJournalToolCallLifecycle } from '../../../../../../shared/agent-session/journal/agent-journal-tool-call-lifecycle'
import type {
  NativeChatBlock,
  NativeChatMessage
} from '../../../../../../shared/native-chat/native-chat-types'
import { isFoldableSettledCommandTaskBlock } from '../../../../../../shared/native-chat/input/task-lists/native-chat-background-task-row'
import { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
import { selectActiveToolCall } from '../../../../../../shared/native-chat/tools/native-chat-tool-activity'
import { NATIVE_CHAT_QUOTE_SOURCE_PROPS } from '../../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import { withoutResultBlock } from '../../../../../../shared/ztc-events/ztc-result-block'
import { withLegacyNativeChatIdeasAsList } from '../../../../../../shared/native-chat/visuals/native-chat-visual-directive'
import { NativeChatPacedMarkdown } from '../../markdown/NativeChatPacedMarkdown'
import { NativeChatCodeBlock } from '../../markdown/code/NativeChatCodeBlock'
import { NativeChatImageAttachments } from '../../media/images/NativeChatImageAttachments'
import { NativeChatReasoningRow } from '../reasoning/NativeChatReasoningRow'
import { NativeChatToolRun } from '../../tools/runs/NativeChatToolRun'
import { NativeChatGalleryMessageContext } from '../../media/images/gallery/native-chat-image-gallery-context'
import { NativeChatMessageTimestamp } from './NativeChatMessageTimestamp'
import { nativeChatAgentRowWords, nativeChatMessageRowBlocks } from './native-chat-message-row-words'
import {
  NativeChatColleagueCanceledRow,
  NativeChatColleagueQuoteBlock,
  NativeChatColleagueWaitingRow
} from './NativeChatColleagueQuoteBlock'
import type {
  NativeChatColleagueContinuation,
  NativeChatColleagueThread
} from '../../conversation/slots/native-chat-colleague-thread-types'

function areAllToolsSettled(tools: readonly NativeChatBlock[]): boolean {
  if (tools.length === 0) {
    return true
  }
  if (selectActiveToolCall(tools, { activeTurnIsWorking: true }) !== null) {
    return false
  }
  return tools.every(
    (block) => block.type !== 'tool-call' || agentJournalToolCallLifecycle(block) !== 'running'
  )
}

function ContinuationRow({
  row,
  isTrailing,
  activeTurnIsWorking,
  trailingRun,
  foldedTools,
  expandSignal,
  runtimeContext,
  onScrollMessageToTop,
  onOpenSubagent,
  isWorkStep
}: {
  row: NativeChatMessage
  isTrailing: boolean
  activeTurnIsWorking: boolean
  trailingRun: boolean
  foldedTools: boolean
  expandSignal: boolean
  runtimeContext?: RuntimeFileOperationArgs | null
  onScrollMessageToTop: (el: HTMLElement) => void
  onOpenSubagent?: (agentId: string) => void
  isWorkStep: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const blocks = nativeChatMessageRowBlocks(row, t)
  const content = deriveNativeChatRowContent(blocks)
  if (row.role === 'reasoning') {
    return (
      <NativeChatReasoningRow
        message={row}
        turnIsWorking={activeTurnIsWorking && isTrailing}
        markdown={content.markdown}
      />
    )
  }
  const rawWords = nativeChatAgentRowWords(row, t)
  const shownWords = rawWords
    ? withLegacyNativeChatIdeasAsList(withoutResultBlock(rawWords)).trim()
    : ''
  const visibleTools = foldedTools ? [] : content.tools
  const visibleBackgroundTasks = foldedTools
    ? content.backgroundTasks.filter((task) => !isFoldableSettledCommandTaskBlock(task))
    : content.backgroundTasks
  const hasTools =
    visibleTools.length > 0 ||
    content.subagentGroups.length > 0 ||
    visibleBackgroundTasks.length > 0
  if (!shownWords && !content.hasImages && !hasTools) {
    return null
  }
  const streaming =
    activeTurnIsWorking &&
    trailingRun &&
    isTrailing &&
    row.blocks.at(-1)?.type === 'text'
  const toolRunLive =
    activeTurnIsWorking && trailingRun && isTrailing && !areAllToolsSettled(visibleTools)
  return (
    <div
      className="flex flex-col gap-1.5"
      data-colleague-continuation-work={isWorkStep ? row.id : undefined}
    >
      {content.hasImages ? (
        <NativeChatImageAttachments
          blocks={content.prose}
          runtimeContext={runtimeContext}
          enablePreview={runtimeContext !== undefined}
        />
      ) : null}
      {shownWords ? (
        <NativeChatPacedMarkdown
          rowKey={row.id}
          data-native-chat-find-entry={row.id}
          savedRevision={row.journalRevision}
          content={shownWords}
          variant="document"
          className="text-sm"
          renderCodeBlock={NativeChatCodeBlock}
          linkifyFilePaths
          {...NATIVE_CHAT_QUOTE_SOURCE_PROPS}
          visualMessageId={row.id}
          streaming={streaming}
        />
      ) : null}
      {hasTools ? (
        <NativeChatGalleryMessageContext value={null}>
          <NativeChatToolRun
            blocks={visibleTools}
            subagentGroups={content.subagentGroups}
            onOpenSubagent={onOpenSubagent}
            backgroundTasks={visibleBackgroundTasks}
            followsProse={Boolean(shownWords) || content.hasImages}
            expandSignal={expandSignal}
            activeTurnIsWorking={toolRunLive}
            trailing={toolRunLive}
            disclosureId={row.id}
            onRevealDiff={onScrollMessageToTop}
            runtimeContext={runtimeContext}
          />
        </NativeChatGalleryMessageContext>
      ) : null}
    </div>
  )
}

function resolveOrderedContinuationRows(continuation: NativeChatColleagueContinuation): {
  rows: readonly NativeChatMessage[]
  answerIds: ReadonlySet<string>
  foldedToolIds: ReadonlySet<string>
  trailingRowId: string | null
} {
  if (continuation.messages) {
    return {
      rows: continuation.messages,
      answerIds: new Set(continuation.answerMessageIds ?? []),
      foldedToolIds: new Set(continuation.foldedToolMessageIds ?? []),
      trailingRowId: continuation.trailingRowId ?? continuation.messages.at(-1)?.id ?? null
    }
  }
  // Compatibility fallback for hand-crafted continuation fixtures supplying (workMessages, message).
  const seen = new Set<string>()
  const rows: NativeChatMessage[] = []
  for (const workMsg of continuation.workMessages) {
    if (!seen.has(workMsg.id)) {
      seen.add(workMsg.id)
      rows.push(workMsg)
    }
  }
  if (continuation.message && !seen.has(continuation.message.id)) {
    seen.add(continuation.message.id)
    rows.push(continuation.message)
  }
  const answerIds = new Set<string>(continuation.message ? [continuation.message.id] : [])
  return {
    rows,
    answerIds,
    foldedToolIds: new Set<string>(),
    trailingRowId: rows.at(-1)?.id ?? null
  }
}

function ContinuationBody({
  continuation,
  turnExpanded,
  expandSignal,
  runtimeContext,
  onScrollMessageToTop,
  onOpenSubagent
}: {
  continuation: NativeChatColleagueContinuation
  turnExpanded: boolean
  expandSignal: boolean
  runtimeContext?: RuntimeFileOperationArgs | null
  onScrollMessageToTop: (el: HTMLElement) => void
  onOpenSubagent?: (agentId: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const { rows, answerIds, foldedToolIds, trailingRowId } =
    resolveOrderedContinuationRows(continuation)
  const showAll = turnExpanded || continuation.activeTurnIsWorking
  const visibleRows = showAll ? rows : rows.filter((row) => answerIds.has(row.id))
  const hasWorkRows = showAll && visibleRows.some((row) => !answerIds.has(row.id))
  if (visibleRows.length === 0 && !continuation.activeTurnIsWorking) {
    return null
  }

  return (
    <div data-colleague-continuation={continuation.turnKey} className="mt-2.5">
      <div
        data-colleague-after-reply={continuation.turnKey}
        className="mb-1 flex items-center gap-1.5 text-xs text-chat-foreground-faint"
      >
        <span>{t('pelago.colleagueReply.afterReply', 'After reply')}</span>
        {continuation.timestamp !== null ? (
          <>
            <span aria-hidden="true">{'\u00b7'}</span>
            <NativeChatMessageTimestamp timestamp={continuation.timestamp} className="text-xs" />
          </>
        ) : null}
      </div>
      <div
        className="flex flex-col gap-2"
        data-colleague-continuation-work={hasWorkRows ? continuation.turnKey : undefined}
      >
        {visibleRows.map((row) => (
          <ContinuationRow
            key={row.id}
            row={row}
            isTrailing={row.id === trailingRowId}
            activeTurnIsWorking={continuation.activeTurnIsWorking}
            trailingRun={continuation.trailingRun}
            foldedTools={!showAll && foldedToolIds.has(row.id)}
            expandSignal={expandSignal}
            runtimeContext={runtimeContext}
            onScrollMessageToTop={onScrollMessageToTop}
            onOpenSubagent={onOpenSubagent}
            isWorkStep={!answerIds.has(row.id)}
          />
        ))}
      </div>
    </div>
  )
}

export const NativeChatColleagueThreadSection = memo(function NativeChatColleagueThreadSection({
  thread,
  turnExpanded,
  expandSignal,
  runtimeContext,
  onScrollMessageToTop,
  onOpenSubagent
}: {
  thread: NativeChatColleagueThread
  turnExpanded: boolean
  expandSignal: boolean
  runtimeContext?: RuntimeFileOperationArgs | null
  onScrollMessageToTop: (el: HTMLElement) => void
  onOpenSubagent?: (agentId: string) => void
}): React.JSX.Element {
  const lastQuoteIndex = thread.entries.findLastIndex((entry) => entry.kind === 'quote')
  const statusRows = (
    <>
      {thread.pending.map((item) => (
        <NativeChatColleagueWaitingRow key={item.refId} pending={item} />
      ))}
      {(thread.canceled ?? []).map((item) => (
        <NativeChatColleagueCanceledRow key={`c:${item.refId}`} pending={item} />
      ))}
    </>
  )
  return (
    <div data-colleague-thread={thread.originTurnKey} className="mt-1">
      {lastQuoteIndex === -1 ? statusRows : null}
      {thread.entries.map((entry, index) => (
        <Fragment
          key={
            entry.kind === 'quote'
              ? `q:${entry.quote.quoteKey}`
              : `c:${entry.continuation.turnKey}`
          }
        >
          {entry.kind === 'quote' ? (
            <NativeChatColleagueQuoteBlock
              quote={entry.quote}
              runtimeContext={runtimeContext}
            />
          ) : (
            <ContinuationBody
              continuation={entry.continuation}
              turnExpanded={turnExpanded}
              expandSignal={expandSignal}
              runtimeContext={runtimeContext}
              onScrollMessageToTop={onScrollMessageToTop}
              onOpenSubagent={onOpenSubagent}
            />
          )}
          {index === lastQuoteIndex ? statusRows : null}
        </Fragment>
      ))}
    </div>
  )
})
