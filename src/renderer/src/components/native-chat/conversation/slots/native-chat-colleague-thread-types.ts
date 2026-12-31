import type { AgentJournalPosition } from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import type {
  NativeChatBlock,
  NativeChatMessage
} from '../../../../../../shared/native-chat/native-chat-types'
import type { NativeChatTurnStatus } from '../../../../../../shared/native-chat/transcript/turns/native-chat-turn-status'
import type { ColleagueReplyBadgeKind } from '../../../../../../shared/ztc-bots/pelago-colleague-reply-parse'

export type NativeChatColleagueLocalImage = Extract<NativeChatBlock, { type: 'image-ref' }>

export type NativeChatColleagueQuote = Readonly<{
  /** Stable disclosure/render key independent of mutable row indexes. */
  quoteKey: string
  refId: string | null
  colleagueBotId: string | null
  colleagueName: string
  botAvatar: string | null
  badge: ColleagueReplyBadgeKind
  body: string
  timestamp: number | null
  sourceMessageId: string
  journalPosition?: AgentJournalPosition
  /** True when a later correction replaced this quote; renders a pointer line in place. */
  superseded?: boolean
  /** True when the quote body is a host-written unanswered notice that a later real reply can correct. */
  isSystemUnanswered?: boolean
  /** Local-only image attachments carried by the colleague message (never remote URLs). */
  localImages?: readonly NativeChatColleagueLocalImage[]
}>

export type NativeChatColleaguePending = Readonly<{
  refId: string
  colleagueBotId: string
  colleagueName: string
  title: string
  sentAt: number | null
  /** The "asked X" card this line stands in for; drawn again once nobody is waited for. */
  cardMessageId?: string
}>

export type NativeChatColleagueContinuation = Readonly<{
  turnKey: string
  /** Primary assistant prose/image reply message after colleague reply; null for quiet settle turns. */
  message: NativeChatMessage | null
  /** Folded tool calls / reasoning messages from the continuation turn, shown when header is expanded or working. */
  workMessages: readonly NativeChatMessage[]
  /** All absorbed non-wake messages of this continuation in exact chronological order, deduplicated. */
  messages?: readonly NativeChatMessage[]
  /** Ids within `messages` that stay visible when settled and collapsed (matches nativeChatTurnFold). */
  answerMessageIds?: readonly string[]
  /** Ids within `answerMessageIds` whose inline tools fold behind the turn bar when collapsed. */
  foldedToolMessageIds?: readonly string[]
  /** Single last speaking/acting message id in this continuation; earlier rows never show as running. */
  trailingRowId?: string | null
  timestamp: number | null
  activeTurnIsWorking: boolean
  trailingRun: boolean
  failedToolCount: number
}>

export type NativeChatColleagueThreadEntry =
  | Readonly<{ kind: 'quote'; quote: NativeChatColleagueQuote }>
  | Readonly<{ kind: 'continuation'; continuation: NativeChatColleagueContinuation }>

export type NativeChatColleagueThread = Readonly<{
  originTurnKey: string
  originMessageId: string
  entries: readonly NativeChatColleagueThreadEntry[]
  pending: readonly NativeChatColleaguePending[]
  /** Delegations explicitly canceled after dispatch; shown as a subtle gray note under the origin. */
  canceled?: readonly NativeChatColleaguePending[]
  /** Every message id absorbed into this slot (wakes, continuations, work rows, botRequest cards). */
  absorbedMessageIds: readonly string[]
  /** Additional settled seconds from inline-merged continuation turns. */
  addedWorkedSeconds: number
  /** Running continuation status when an inline-merged turn is still working. */
  activeContinuationStatus?: NativeChatTurnStatus
  hasFoldableWork: boolean
  foldedFailedToolCount: number
}>

export type NativeChatColleagueOriginLink = Readonly<{
  originTurnKey: string
  originMessageId: string
  /** First 30 code points of the originating message for the clickable "Continuing: …" chip. */
  preview: string
}>

export type NativeChatColleagueThreadStats = Readonly<{
  /** Total messages processed during the most recent index update (1 on single append). */
  lastProcessedMessages: number
  /** Cumulative count of messages parsed through WeakMap extraction. */
  totalParsedMessages: number
  /** True when the last update took the incremental prefix fast path. */
  incremental: boolean
}>

export type NativeChatColleagueRepliesConfig = Readonly<{
  enabled: boolean
  /** Optional bot id -> display name lookup for legacy tool-call target disambiguation. */
  botNameById?: ReadonlyMap<string, string>
  /** What is known of work this chat handed out: true while being done, false once it is over. */
  delegationOpenById?: ReadonlyMap<string, boolean>
  /** Delegations explicitly canceled, so the origin shows a canceled trace instead of disappearing silently. */
  canceledDelegationIds?: ReadonlySet<string>
}>
