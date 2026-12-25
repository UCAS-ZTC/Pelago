import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { useTranslate } from '@/i18n/use-translate'
import { openBotGroupFullReplySpill } from './bot-group-full-reply-open'
import { memo, useCallback, useMemo, useState } from 'react'
import { createNativeChatMessageListProjection } from '../native-chat/conversation/projection/native-chat-message-list-projection'
import { ExternalLink, FileText, HelpCircle, Reply, Square } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { NativeChatWorkingStatus } from '../native-chat/conversation/turns/NativeChatWorkingStatus'
import type { NativeChatTranscriptRowContext } from '../native-chat/messages/rows/NativeChatTranscriptRow'
import { NativeChatTranscriptRowStack } from '../native-chat/viewport/virtualization/NativeChatTranscriptItems'
import { desktopStructuredTranscript } from '../native-chat/conversation/projection/structured-agent-session-message-projection'
import { buildNativeChatTranscriptSlots } from '../native-chat/conversation/slots/native-chat-transcript-slots'
import { useNativeChatSubagentScope } from '../native-chat/subagents/use-native-chat-subagent-scope'
import {
  closeNativeChatSubagentOnEscape,
  noteNativeChatSubagentParent,
  openNativeChatSubagent,
  useNativeChatOpenSubagent,
  type NativeChatSubagentView
} from '../native-chat/subagents/native-chat-open-subagent'
import { useBotAvatarLook } from './bot-avatar-image'
import { botFallback } from '../../../../shared/bots/bot-avatar-fallback'
import {
  type BotGroupTurn as Turn,
  withBotGroupTurnAnswer
} from '../../../../shared/bots/bot-group'
import type { BotGroupSession } from './BotGroupSessionReader'
import type { NativeChatTurnStatus } from '../../../../shared/native-chat/transcript/turns/native-chat-turn-status'

import { BotGroupTranscriptOwner, type useBotGroupFileContexts } from './BotGroupTranscriptOwner'
import {
  useNativeChatExplicitFileOpener,
  useNativeChatFileLinkClick
} from '../native-chat/links/actions/use-native-chat-file-link-click'
import { useRecheckNativeChatFileLinksWhenSettled } from '../native-chat/links/actions/use-native-chat-file-link-existence'
import { NativeChatLinkProviders } from '../native-chat/links/actions/NativeChatLinkProviders'
import { NativeChatBotAnswerContext } from '../native-chat/messages/rows/native-chat-bot-answer-context'
import type { CommentMarkdownLinkClickHandler } from '@/components/comment-markdown/comment-markdown-element-renderers'
import { routeNativeChatHref } from '../../../../shared/native-chat/file-access/native-chat-href-routing'
import type { BotGroupRoomLinks } from './use-bot-group-room-links'
import { type BotGroupTranscriptRows, useBotGroupTranscriptRows } from './bot-group-transcript-rows'
import { botCodedText } from '../../../../shared/bots/bot-failure-copy'
import { localizePelagoDirectTurnNotice } from '../native-chat/messages/notices/pelago-direct-notice-i18n'
const noItems: never[] = []
export const BotGroupTurn = memo(function BotGroupTurn({
  hostId,
  turn,
  clarificationSourceOpId,
  roomWorkspacePath,
  session,
  onStop,
  onReply,
  scrollMessageToTop,
  files,
  roomLinks,
  roomRows,
  tabId,
  isVisible
}: {
  /** The group's host, which runs its members. */
  hostId: ExecutionHostId
  turn: Turn
  clarificationSourceOpId?: string
  roomWorkspacePath?: string | null
  files: ReturnType<typeof useBotGroupFileContexts> extends Map<string, infer Context>
    ? Context | null
    : never
  roomLinks: BotGroupRoomLinks
  roomRows: BotGroupTranscriptRows
  tabId: string
  isVisible: boolean
  session?: BotGroupSession
  onStop: (botId: string) => void
  onReply: (botId: string, options?: { clarificationSourceOpId?: string }) => void
  scrollMessageToTop: (element: HTMLElement) => void
}): React.JSX.Element {
  const t = useTranslate()
  useUiLanguageRevision()
  const [expanded, setExpanded] = useState(false)
  const bot = useMemo(
    () => ({
      hostId,
      id: turn.botId,
      name: turn.botName,
      avatar: turn.avatar,
      avatarColor: turn.avatarColor,
      avatarOutfit: turn.avatarOutfit
    }),
    [hostId, turn.botId, turn.botName, turn.avatar, turn.avatarColor, turn.avatarOutfit]
  )
  const { src, outfit } = useBotAvatarLook(bot)
  const submissions = session?.submissions ?? noItems
  const readTurn = session?.groupTurnItems
  const items = useMemo(
    () => turn.frozenItems ?? readTurn?.(turn.operationId, turn.workerDispatchIds) ?? noItems,
    [turn.frozenItems, turn.operationId, turn.workerDispatchIds, readTurn]
  )
  const canonical = items.find((item) => item.body.kind === 'turn')
  const lifecycle = canonical?.body.kind === 'turn' ? canonical.body : null
  const submission = submissions.find(
    (item) => item.clientMessageId === turn.operationId || item.queuedMessageId === turn.operationId
  )
  const queued = session?.queuedMessages.holds(turn.operationId)
  const rawRejection =
    (turn.error === undefined ? null : botCodedText(turn.error, turn.failure, t)) ??
    (submission?.dispatchState === 'rejected' ? submission.reason : null)
  const rejection = rawRejection === null ? null : localizePelagoDirectTurnNotice(rawRejection, t)
  const turnStarted = Boolean(lifecycle)
  const working = !turn.revoked && !rejection && lifecycle?.state === 'running'
  const hasTranscriptErrorNotice = useMemo(
    () =>
      items.some(
        (item) =>
          item.body.kind === 'status' &&
          (item.body.tone === 'error' || Boolean(item.body.failure) || Boolean(item.body.orcaStop))
      ),
    [items]
  )
  const effectiveVerdict =
    lifecycle?.outcome ?? (turnStarted && rejection ? 'failure' : undefined)
  const status = useMemo<NativeChatTurnStatus>(
    () => ({
      thinking: false,
      startedAt: lifecycle?.startedAt ?? null,
      workedSeconds:
        lifecycle && (lifecycle.state !== 'running' || Boolean(rejection))
          ? (lifecycle.durationMs ??
              (lifecycle.completedAt !== undefined && lifecycle.startedAt !== undefined
                ? lifecycle.completedAt - lifecycle.startedAt
                : 0)) / 1000
          : null,
      verdict: effectiveVerdict
    }),
    [effectiveVerdict, lifecycle, rejection]
  )
  const projection = useMemo(() => desktopStructuredTranscript.transcript(items), [items])
  const project = useMemo(() => createNativeChatMessageListProjection(), [])
  const projected = useMemo(
    () => project(projection.messages, { items, submissions }),
    [project, projection.messages, items, submissions]
  )
  const messages = useMemo(
    () =>
      withBotGroupTurnAnswer(
        projected.conversation.filter((message) => message.role !== 'user'),
        { operationId: turn.operationId, answer: turn.answer }
      ),
    [projected.conversation, turn.operationId, turn.answer]
  )
  useBotGroupTranscriptRows(roomRows, turn.operationId, messages)
  // Each room turn opens its subagents in place, as a chat pane does, keyed to this turn.
  const subagentKey = `bot-group-turn:${turn.operationId}`
  const openId = useNativeChatOpenSubagent(subagentKey)?.agentId ?? null
  const subagentView = useMemo<NativeChatSubagentView>(
    () => ({
      agentId: openId,
      open: (agentId) => openNativeChatSubagent(subagentKey, agentId),
      noteParent: (parentId) =>
        openId === null ? undefined : noteNativeChatSubagentParent(subagentKey, openId, parentId)
    }),
    [openId, subagentKey]
  )
  const scope = useNativeChatSubagentScope({
    view: subagentView,
    conversation: messages,
    subagentRows: projected.subagentRows,
    roster: session?.subagentRoster,
    journalItems: items,
    journalSubmissions: submissions,
    latestTurn: undefined,
    isWorking: working
  })
  const subagentOpen = scope.agentId !== null
  const scopeMessages = scope.messages
  const subagentHeads = scope.heads
  const expandedKeys = useMemo(
    () => (expanded ? new Set([turn.operationId]) : new Set<string>()),
    [expanded, turn.operationId]
  )
  const slots = useMemo(
    () =>
      buildNativeChatTranscriptSlots({
        messages: scopeMessages,
        // A subagent's own rows sit in no turn of the room's.
        turnKeys: scopeMessages.map(() => (subagentOpen ? undefined : turn.operationId)),
        liveTurnKey: working && !subagentOpen ? turn.operationId : undefined,
        receipts: projection.receipts,
        turnStatuses: {
          active: working && !subagentOpen ? status : null,
          completedByTurn: working || subagentOpen ? {} : { [turn.operationId]: status }
        },
        expandedTurnKeys: expandedKeys,
        turnDiffs: new Map(),
        isWorking: scope.working,
        lifecycleWorking: scope.working,
        subagentHeads,
        botAnswers: true
      }),
    [
      scopeMessages,
      subagentOpen,
      turn.operationId,
      working,
      projection.receipts,
      status,
      expandedKeys,
      scope.working,
      subagentHeads
    ]
  )
  // The turn's own header line draws its status; its rows must not draw it again.
  const rows = useMemo(
    () => slots.map((slot) => (slot.kind === 'message' ? { ...slot, status: undefined } : slot)),
    [slots]
  )
  useRecheckNativeChatFileLinksWhenSettled(files?.existence ?? null, working)
  const openFileLink = useNativeChatFileLinkClick(
    files?.fileLinkContext ?? null,
    roomLinks.request,
    roomLinks.rootRef
  )
  const openFile = useNativeChatExplicitFileOpener(files?.fileLinkContext ?? null)
  // A member's file paths resolve in its own folder; web links open from the room's tab.
  const onLinkClick = useCallback<CommentMarkdownLinkClickHandler>(
    (event, href) =>
      (routeNativeChatHref(href).kind === 'file' ? openFileLink : roomLinks.onLinkClick)?.(
        event,
        href
      ),
    [openFileLink, roomLinks.onLinkClick]
  )
  const context: NativeChatTranscriptRowContext = {
    runtimeContext: files?.runtimeContext,
    expandSignal: false,
    revealedDiff: null,
    taskListPredecessors: new Map(),
    expandedTurnIds: expandedKeys,
    onToggleExpandedTurn: () => setExpanded(!expanded),
    onOpenSubagent: scope.open,
    onScrollMessageToTop: scrollMessageToTop,
    readerAtEnd: () => true,
    onRevealDiff: () => {},
    actionablePromptIds: session?.hostWork?.actionablePromptIds
  }
  const waiting = !lifecycle && !rejection
  const membershipEnded = turn.revoked && lifecycle?.state !== 'completed'
  const pendingLabel = membershipEnded
    ? t('bots.groups.memberRemoved', 'Member removed')
    : waiting
      ? queued
        ? t('components.native-chat.queuedMessages.queued', 'Queued')
        : submission?.dispatchState === 'unknown'
          ? t('bots.groups.deliveryUnconfirmed', 'Delivery unconfirmed')
          : submission?.handoverRecorded && !submission.handedOverAt
            ? t('components.native-chat.queuedMessages.queued', 'Queued')
            : t('bots.groups.starting', 'Starting…')
      : !turnStarted && rejection
        ? t('bots.groups.notStarted', 'Not started')
        : undefined
  const showRejectionBanner = Boolean(rejection) && !(turnStarted && hasTranscriptErrorNotice)
  const handleOpenFullReply = useCallback(
    () =>
      openBotGroupFullReplySpill({
        hostId,
        roomWorkspacePath,
        relativePath: turn.fullReplyPath,
        t
      }),
    [hostId, roomWorkspacePath, t, turn.fullReplyPath]
  )

  return (
    <BotGroupTranscriptOwner
      context={files}
      sessionId={turn.sessionId}
      tabId={tabId}
      isVisible={isVisible}
    >
      {/* File links open on the member's host; room links go to the room. */}
      <NativeChatLinkProviders links={{ onLinkClick, openFile }}>
        <section
          data-group-turn={turn.operationId}
          data-group-bot={turn.botId}
          className="space-y-4"
          onKeyDown={(event) => closeNativeChatSubagentOnEscape(event, subagentKey)}
        >
          <NativeChatWorkingStatus
            bot={{ name: turn.botName, src, outfit, fallback: botFallback(bot), showName: true }}
            {...status}
            pendingLabel={pendingLabel}
            workedSeconds={
              membershipEnded || waiting || (!turnStarted && Boolean(rejection))
                ? 0
                : status.workedSeconds
            }
            expanded={expanded}
            onToggleExpanded={lifecycle ? () => setExpanded(!expanded) : undefined}
            actions={
              <>
                {!turn.revoked && !rejection && (working || waiting) ? (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t('bots.groups.stopValue', 'Stop {{value0}}', {
                      value0: turn.botName
                    })}
                    onClick={() => onStop(turn.botId)}
                  >
                    <Square className="size-3" />
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t('bots.groups.replyToValue', 'Reply to {{value0}}', {
                    value0: turn.botName
                  })}
                  onClick={() => onReply(turn.botId)}
                >
                  <Reply className="size-3.5" />
                </Button>
              </>
            }
          />
          {showRejectionBanner ? (
            <p role="alert" className="text-sm text-chat-warning [overflow-wrap:anywhere]">
              {rejection}
            </p>
          ) : null}
          {!working && !rejection && (turn.clarificationNeeded || turn.fullReplyPath) ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {turn.clarificationNeeded ? (
                <>
                  <Badge variant="warning" data-group-turn-clarification="">
                    <HelpCircle aria-hidden />
                    <span>{t('pelago.warroom.clarificationPendingBadge', 'Needs clarification')}</span>
                  </Badge>
                  {!turn.revoked ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      data-group-turn-reply-clarify=""
                      aria-label={t(
                        'pelago.warroom.replyToClarifyBot',
                        'Reply to clarify with {{name}}',
                        { name: turn.botName }
                      )}
                      onClick={() =>
                        onReply(
                          turn.botId,
                          clarificationSourceOpId ? { clarificationSourceOpId } : undefined
                        )
                      }
                    >
                      <Reply aria-hidden />
                      <span>{t('pelago.warroom.replyToClarify', 'Reply to clarify')}</span>
                    </Button>
                  ) : null}
                </>
              ) : null}
              {turn.fullReplyPath ? (
                <button
                  type="button"
                  data-group-turn-full-reply={turn.fullReplyPath}
                  title={t('pelago.warroom.openFullReplyTitle', 'Open full reply: {{path}}', {
                    path: turn.fullReplyPath
                  })}
                  aria-label={t('pelago.warroom.openFullReplyTitle', 'Open full reply: {{path}}', {
                    path: turn.fullReplyPath
                  })}
                  onClick={() => void handleOpenFullReply()}
                  className="inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-0.5 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:bg-accent/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <FileText className="size-3 shrink-0 text-primary/80" aria-hidden />
                  <span className="min-w-0 truncate">
                    {t('pelago.warroom.fullReplySavedNotice', 'Full reply saved to {{path}}', {
                      path: turn.fullReplyPath
                    })}
                  </span>
                  <ExternalLink className="size-2.5 shrink-0 opacity-70" aria-hidden />
                </button>
              ) : null}
            </div>
          ) : null}
          {scope.bar}
          {scope.lead}
          <NativeChatBotAnswerContext value>
            <NativeChatTranscriptRowStack slots={rows} context={context} />
          </NativeChatBotAnswerContext>
        </section>
      </NativeChatLinkProviders>
    </BotGroupTranscriptOwner>
  )
})
