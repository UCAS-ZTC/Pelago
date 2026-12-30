import { useMemo } from 'react'
import { ListTodo } from 'lucide-react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useBotItemOwnerName } from '@/lib/bot-item-owner-name'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { NativeChatMessage } from '../../../../../../shared/native-chat/native-chat-types'
import { botItemMailOwner, isBotItemMailSource } from '../../../../../../shared/bots/bot-item-owner'
import { agentMessageSendersShown } from '../../../../../../shared/agent-session/journal/agent-session-message-source'
import type { ShownMessageSource } from '../../../../../../shared/agent-session/view/messages/shown-message-source'
import {
  agentMessageHeading,
  agentMessagePrimarySender,
  agentMessageCanCopy,
  agentMessageWaitingQueuedId,
  agentMessageHeadingNamesRecipient,
  type AgentMessageHeading
} from '../../../../../../shared/agent-session/view/messages/agent-message-presentation'
import {
  foldedMailCard,
  foldedMailSenderLabel
} from '../../../../../../shared/agent-session/view/messages/folded-mail-card'
import { localizeDelegationNotesIn } from '@/components/pelago-org/pelago-delegation-localized-messages'
import { agentMessageTranscriptText } from '../../../../../../shared/agent-session/view/messages/agent-message-display-text'
import { agentMessagePreviewLine } from '../../../../../../shared/agent-session/view/messages/agent-message-preview-line'
import { agentMessageSessionWorker } from '../../../../../../shared/agent-session/view/messages/agent-message-dispatch'
import {
  senderActivityBadge,
  sessionWorkerActivityBadge
} from '../../../../../../shared/orchestration/workers/worker-activity-badge'
import { NativeChatAgentMessageSenderNames } from '../agent-senders/NativeChatAgentMessageSenders'
import { useAgentMessageSenderView } from '../agent-senders/native-chat-agent-message-sender-view'
import { useAgentMessageSenderName } from '../agent-senders/native-chat-agent-message-sender-label'
import { NativeChatAgentMessageAvatar } from '../agent-senders/NativeChatAgentMessageAvatar'
import { useNativeChatVisualOwner } from '../../media/visuals/native-chat-visual-owner'
import { useNativeChatWorkers } from '../../native-chat-workers-context'
import { NativeChatMarkdown } from '../../markdown/NativeChatMarkdown'
import { NativeChatTextAttachments } from '../../media/text/NativeChatTextAttachments'
import { NativeChatCodeBlock } from '../../markdown/code/NativeChatCodeBlock'
import { NativeChatMessageTimestamp } from './NativeChatMessageTimestamp'
import { NativeChatImageAttachments } from '../../media/images/NativeChatImageAttachments'
import {
  NATIVE_CHAT_READABLE_MIN,
  NATIVE_CHAT_READABLE_SHARE
} from '../events/native-chat-inline-chip'
import { NativeChatAgentMessageRow } from './NativeChatAgentMessageRow'
import { NativeChatFoldedMailCard } from './NativeChatFoldedMailCard'
import { ItemChip } from '../../bot-items/NativeChatBotItemNoteRow'
import {
  agentMessageRowLead,
  agentMessageRowFallback,
  agentMessageRowRecipientName
} from './agent-message-row-lead'
import { pelagoWorkHeadingWord } from '../../../../../../shared/ztc-bots/pelago-work-notice-words'
import { formatModelSubrunNoticeView } from './pelago-subrun-notice-ui'
import { NativeChatWaitingAgentMailActions } from '../../queue/NativeChatWaitingAgentMailActions'

/** The one word drawn before the name for a start, a hand-off or a task; a plain message draws none. */
function kindWord(heading: AgentMessageHeading, t: Translate): string | null {
  switch (heading) {
    case 'started':
    case 'started-agent':
      return t('components.native-chat.agentMessage.kind.started', 'Started')
    case 'reopened-worker':
      return t('components.native-chat.agentMessage.kind.reopened', 'Reopened')
    case 'followed-up-worker':
      return t('components.native-chat.agentMessage.kind.followedUp', 'Follow-up')
    case 'handed-off':
      return t('components.native-chat.agentMessage.kind.handedOff', 'Handed off')
    case 'task':
      return t('components.native-chat.agentMessage.kind.task', 'Task')
    case 'worker':
    case 'coordinator':
    case 'generic':
      return null
    default:
      return pelagoWorkHeadingWord(heading, t)
  }
}

type AgentMessageCardProps = {
  message: NativeChatMessage
  from: ShownMessageSource
  runtimeContext?: RuntimeFileOperationArgs | null
  textAttachmentContent?: string
  onRefolded: () => void
}

/** A message between agents (a start, a task, a worker's update) as one line: the sender's agent mark
 *  with its worker's state, its name and the message's first line, with the whole message opening below. */
export function NativeChatAgentMessageCard(props: AgentMessageCardProps): React.JSX.Element {
  const { message, from, runtimeContext, onRefolded } = props
  const owner = useNativeChatVisualOwner()
  const worktreeId = owner?.worktreeId ?? runtimeContext?.worktreeId ?? null
  const target = owner?.target ?? runtimeContext?.target
  const folded = useMemo(
    () => foldedMailCard(message.blocks, from, message.shortened),
    [message.blocks, from, message.shortened]
  )
  if (folded) {
    return (
      <NativeChatFoldedMailCard
        message={message}
        from={from}
        folded={folded}
        worktreeId={worktreeId}
        target={target}
        runtimeContext={runtimeContext}
        onRefolded={onRefolded}
      />
    )
  }
  return <SingleAgentMessageCard {...props} worktreeId={worktreeId} target={target} />
}

function SingleAgentMessageCard({
  message,
  from,
  runtimeContext,
  textAttachmentContent,
  onRefolded,
  worktreeId,
  target
}: AgentMessageCardProps & {
  worktreeId: string | null
  target?: RuntimeClientTarget
}): React.JSX.Element {
  const t = useTranslate()
  // A sender's status change redraws the row; the body's text and first line are read once per body.
  const text = useMemo(() => {
    const words = agentMessageTranscriptText(message.blocks, from, message.shortened)
    return from.workNotice ? localizeDelegationNotesIn(t, words) : words
  }, [message.blocks, from, message.shortened, t])
  const subrunView = useMemo(() => {
    if (from.workNotice?.origin !== 'subrun') {
      return null
    }
    const raw = message.blocks
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('\n')
    return formatModelSubrunNoticeView(raw, t)
  }, [from.workNotice?.origin, message.blocks, t])
  const worker = agentMessageSessionWorker(message, useNativeChatWorkers())
  const sender = agentMessagePrimarySender(from)
  const dispatchId = message.agentStartDispatchId ?? worker?.dispatchId
  const { shown, more } = agentMessageSendersShown(from)
  // Mail from several senders resolves each by its own address, as the sender names do.
  const senderDispatchId = shown.length > 1 ? undefined : dispatchId
  const canCopy = agentMessageCanCopy(subrunView ? subrunView.detailsMarkdown : text)
  const merged = message.mergedEvents ?? []
  const hasImages = message.blocks.some((block) => block.type === 'image-ref')
  const expandable = canCopy || Boolean(subrunView?.hasDetails) || merged.length > 0 || hasImages
  const heading = agentMessageHeading(from, message)
  const words = agentMessageRowLead(heading, t)
  const items = message.agentStartItems ?? []
  const forItems = t('components.native-chat.agentMessage.row.forItems', 'for')
  const preview = useMemo(() => agentMessagePreviewLine(text), [text])
  const senderName = useAgentMessageSenderName(sender, worktreeId, target, senderDispatchId)
  const label = foldedMailSenderLabel(sender, senderName, agentMessageRowFallback(heading, t))
  const title = agentMessageHeadingNamesRecipient(heading)
    ? agentMessageRowRecipientName(label, t)
    : label
  const isItemMail = isBotItemMailSource(from)
  const itemOwnerName = useBotItemOwnerName(botItemMailOwner(from), target)
  const itemUpdateLabel = t('bots.items.chat.itemUpdate', 'Item update')
  const view = useAgentMessageSenderView(sender, worktreeId, target, dispatchId)
  // Not taken by the agent yet: dimmed, with no time, until its delivered row replaces it in place.
  const waiting = message.queued === true
  const waitingId = agentMessageWaitingQueuedId(message)
  const badge = worker
    ? worker.state === 'failed'
      ? 'failed'
      : sessionWorkerActivityBadge(worker)
    : sender?.party.address.startsWith('dispatch:')
      ? senderActivityBadge(view.dot)
      : sender?.relation !== 'worker' && view.dot === 'working'
        ? 'running'
        : null
  return (
    <NativeChatAgentMessageRow
      className={waiting ? 'w-full opacity-70' : 'w-full'}
      icon={
        isItemMail ? (
          <ListTodo className="size-3.5 text-chat-foreground-faint" aria-hidden />
        ) : (
          <NativeChatAgentMessageAvatar
            sender={sender}
            work={from.workNotice?.kind}
            dispatchId={dispatchId}
            agentType={worker?.agent ?? view.agentType}
            worktreeId={worktreeId}
            target={target}
          />
        )
      }
      badge={isItemMail || subrunView !== null || (waiting && badge !== 'failed') ? null : badge}
      kind={isItemMail || subrunView !== null ? null : kindWord(heading, t)}
      lead={
        subrunView
          ? subrunView.headline
          : isItemMail
            ? itemOwnerName
              ? t('bots.items.chat.itemUpdateForBot', 'Item update, for {{name}}', {
                  name: itemOwnerName
                })
              : itemUpdateLabel
            : words
      }
      spokenNames={
        isItemMail || subrunView !== null
          ? ''
          : `${label}${shown.length + more > 1 ? ` +${shown.length + more - 1}` : ''}${items.length > 0 ? ` ${forItems} ${items.map((item) => item.title).join(', ')}` : ''}`
      }
      wideNames={subrunView !== null}
      names={(spoken) =>
        subrunView ? (
          <span
            aria-hidden="true"
            className={NATIVE_CHAT_READABLE_SHARE}
            title={subrunView.headline}
          >
            {subrunView.headline}
          </span>
        ) : isItemMail ? (
          itemOwnerName ? (
            <>
              <span aria-hidden="true" className="shrink-0 font-normal text-chat-foreground-faint">
                {t('bots.items.chat.forBotLead', 'For')}
              </span>
              <span aria-hidden="true" className={NATIVE_CHAT_READABLE_SHARE} title={itemOwnerName}>
                {itemOwnerName}
              </span>
            </>
          ) : (
            <span aria-hidden="true" className={NATIVE_CHAT_READABLE_SHARE}>
              {itemUpdateLabel}
            </span>
          )
        ) : (
          <>
            <NativeChatAgentMessageSenderNames
              from={from}
              shown={shown}
              more={more}
              chatWorktreeId={worktreeId}
              target={target}
              dispatchId={dispatchId}
              spoken={spoken}
              name={senderName}
              label={label}
              title={title}
            />
            {/* A start joined with its item link names the items it was for. */}
            {items.length > 0 ? (
              <>
                <span aria-hidden={!spoken || undefined} className="shrink-0 font-normal">
                  {forItems}
                </span>
                {/* Overflow chips wrap out of view whole but scroll into view when focused. The items take
                    free room before the name grows past its floor. */}
                <span
                  data-agent-start-items
                  className={`${NATIVE_CHAT_READABLE_MIN} flex max-h-5 max-w-fit grow-[calc(infinity)] basis-0 flex-wrap gap-1 overflow-clip focus-within:overflow-hidden`}
                >
                  {items.map((item) => (
                    <ItemChip
                      key={item.uid}
                      item={item}
                      className="max-w-fit flex-1 basis-0 focus-visible:ring-inset"
                    />
                  ))}
                </span>
              </>
            ) : null}
          </>
        )
      }
      preview={subrunView ? '' : preview.line}
      more={
        (subrunView ? subrunView.hasDetails : preview.more) ||
        merged.length > 0 ||
        hasImages ||
        textAttachmentContent !== undefined ||
        message.shortened === true
      }
      timestamp={waiting ? null : message.timestamp}
      spokenState={
        waiting
          ? t('components.native-chat.agentMessage.row.notSentYet', 'not sent yet')
          : undefined
      }
      action={
        waitingId ? <NativeChatWaitingAgentMailActions queuedMessageId={waitingId} /> : undefined
      }
      disclosureKey={`agent-message:${message.queuedMessageId ?? message.id}`}
      onOpenChange={(open) => {
        if (!open) {
          requestAnimationFrame(onRefolded)
        }
      }}
      details={
        expandable ? (
          <>
            <NativeChatImageAttachments
              blocks={message.blocks}
              runtimeContext={runtimeContext}
              enablePreview={runtimeContext !== undefined}
            />
            <NativeChatTextAttachments
              content={textAttachmentContent ?? (subrunView ? subrunView.detailsMarkdown : text)}
              structured={textAttachmentContent !== undefined}
              runtimeContext={runtimeContext}
              renderText={() => (
                <NativeChatMarkdown
                  rowKey={message.id}
                  data-native-chat-find-entry={message.id}
                  content={subrunView ? subrunView.detailsMarkdown : text}
                  variant="document"
                  className="text-sm"
                  renderCodeBlock={NativeChatCodeBlock}
                />
              )}
            />
            {merged.map((earlier) => (
              <MergedAgentMessage key={earlier.id} message={earlier} newerLead={words} />
            ))}
          </>
        ) : null
      }
    />
  )
}

/** An earlier message about the same Dispatch, under the newer row it merged into: its time (and
 *  its lead when it differs, as "Started", with the items its start was for), then its words. */
function MergedAgentMessage({
  message,
  newerLead
}: {
  message: NativeChatMessage
  newerLead: string
}): React.JSX.Element {
  const t = useTranslate()
  const from = message.from
  const heading = from && agentMessageHeading(from, message)
  const text = agentMessageTranscriptText(message.blocks, from, message.shortened)
  return (
    <>
      <p className="flex min-w-0 items-center gap-1 text-xs text-chat-foreground-faint">
        {heading && agentMessageRowLead(heading, t) !== newerLead ? (
          <span>{agentMessageRowLead(heading, t, true)}</span>
        ) : null}
        {message.agentStartItems?.length ? (
          <>
            <span>{t('components.native-chat.agentMessage.row.forItems', 'for')}</span>
            {message.agentStartItems.map((item) => (
              <ItemChip key={item.uid} item={item} />
            ))}
          </>
        ) : null}
        <NativeChatMessageTimestamp timestamp={message.timestamp} />
      </p>
      {text.trim() ? (
        <NativeChatMarkdown
          rowKey={message.id}
          data-native-chat-find-entry={message.id}
          content={text}
          variant="document"
          className="text-sm"
          renderCodeBlock={NativeChatCodeBlock}
        />
      ) : null}
    </>
  )
}
