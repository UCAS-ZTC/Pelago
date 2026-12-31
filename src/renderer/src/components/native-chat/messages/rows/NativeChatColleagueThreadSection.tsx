// Renders attached colleague quote blocks, waiting lines, and inline continuations inside the
// originating assistant message bubble. Quotes remain memoized while a continuation streams.
import { Fragment, memo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { deriveNativeChatRowContent } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-row-content'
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
  NativeChatColleagueQuoteBlock,
  NativeChatColleagueWaitingRow
} from './NativeChatColleagueQuoteBlock'
import type {
  NativeChatColleagueContinuation,
  NativeChatColleagueThread
} from '../../conversation/slots/native-chat-colleague-thread-types'

function ContinuationWorkRows({
  continuation,
  expandSignal,
  runtimeContext,
  onScrollMessageToTop,
  onOpenSubagent
}: {
  continuation: NativeChatColleagueContinuation
  expandSignal: boolean
  runtimeContext?: RuntimeFileOperationArgs | null
  onScrollMessageToTop: (el: HTMLElement) => void
  onOpenSubagent?: (agentId: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (continuation.workMessages.length === 0) {
    return null
  }
  return (
    <div className="my-2 flex flex-col gap-2" data-colleague-continuation-work={continuation.turnKey}>
      {continuation.workMessages.map((workMsg) => {
        const blocks = nativeChatMessageRowBlocks(workMsg, t)
        const content = deriveNativeChatRowContent(blocks)
        if (workMsg.role === 'reasoning') {
          return (
            <NativeChatReasoningRow
              key={workMsg.id}
              message={workMsg}
              turnIsWorking={continuation.activeTurnIsWorking}
              markdown={content.markdown}
            />
          )
        }
        // What was said between the steps; the last words are drawn by the body below.
        const said =
          workMsg.id === continuation.message?.id
            ? ''
            : withoutResultBlock(nativeChatAgentRowWords(workMsg, t)).trim()
        const words = said ? (
          <NativeChatPacedMarkdown
            rowKey={workMsg.id}
            savedRevision={workMsg.journalRevision}
            content={said}
            variant="document"
            className="text-sm"
            renderCodeBlock={NativeChatCodeBlock}
            linkifyFilePaths
            visualMessageId={workMsg.id}
            streaming={false}
          />
        ) : null
        if (
          content.tools.length === 0 &&
          content.subagentGroups.length === 0 &&
          content.backgroundTasks.length === 0
        ) {
          return words ? <Fragment key={workMsg.id}>{words}</Fragment> : null
        }
        return (
          <NativeChatGalleryMessageContext key={workMsg.id} value={null}>
            {words}
            <NativeChatToolRun
              blocks={content.tools}
              subagentGroups={content.subagentGroups}
              onOpenSubagent={onOpenSubagent}
              backgroundTasks={content.backgroundTasks}
              followsProse={false}
              expandSignal={expandSignal}
              activeTurnIsWorking={continuation.activeTurnIsWorking}
              trailing={continuation.trailingRun}
              disclosureId={workMsg.id}
              onRevealDiff={onScrollMessageToTop}
              runtimeContext={runtimeContext}
            />
          </NativeChatGalleryMessageContext>
        )
      })}
    </div>
  )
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
  const message = continuation.message
  const blocks = message ? nativeChatMessageRowBlocks(message, t) : null
  const content = blocks ? deriveNativeChatRowContent(blocks) : null
  const rawWords = message ? nativeChatAgentRowWords(message, t) : ''
  const shownWords = rawWords ? withLegacyNativeChatIdeasAsList(withoutResultBlock(rawWords)) : ''
  const showWork =
    continuation.workMessages.length > 0 && (turnExpanded || continuation.activeTurnIsWorking)
  const hasVisibleBody = Boolean(shownWords) || Boolean(content?.hasImages)
  if (!hasVisibleBody && !showWork) {
    return null
  }
  const streaming =
    message !== null &&
    continuation.activeTurnIsWorking &&
    continuation.trailingRun &&
    message.blocks.at(-1)?.type === 'text'

  return (
    <div data-colleague-continuation={continuation.turnKey} className="mt-2.5">
      {hasVisibleBody || continuation.activeTurnIsWorking ? (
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
      ) : null}
      {showWork ? (
        <ContinuationWorkRows
          continuation={continuation}
          expandSignal={expandSignal}
          runtimeContext={runtimeContext}
          onScrollMessageToTop={onScrollMessageToTop}
          onOpenSubagent={onOpenSubagent}
        />
      ) : null}
      {content?.hasImages ? (
        <NativeChatImageAttachments
          blocks={content.prose}
          runtimeContext={runtimeContext}
          enablePreview={runtimeContext !== undefined}
        />
      ) : null}
      {message && shownWords ? (
        <NativeChatPacedMarkdown
          rowKey={message.id}
          data-native-chat-find-entry={message.id}
          savedRevision={message.journalRevision}
          content={shownWords}
          variant="document"
          className="text-sm"
          renderCodeBlock={NativeChatCodeBlock}
          linkifyFilePaths
          {...NATIVE_CHAT_QUOTE_SOURCE_PROPS}
          visualMessageId={message.id}
          streaming={streaming}
        />
      ) : null}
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
  return (
    <div data-colleague-thread={thread.originTurnKey} className="mt-1">
      {lastQuoteIndex === -1
        ? thread.pending.map((item) => (
            <NativeChatColleagueWaitingRow key={item.refId} pending={item} />
          ))
        : null}
      {thread.entries.map((entry, index) => (
        <Fragment
          key={
            entry.kind === 'quote'
              ? `q:${entry.quote.quoteKey}`
              : `c:${entry.continuation.turnKey}`
          }
        >
          {entry.kind === 'quote' ? (
            <NativeChatColleagueQuoteBlock quote={entry.quote} />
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
          {index === lastQuoteIndex
            ? thread.pending.map((item) => (
                <NativeChatColleagueWaitingRow key={item.refId} pending={item} />
              ))
            : null}
        </Fragment>
      ))}
    </div>
  )
})
