// Wordless journal status row written into an asking employee's active turn when a delegation
// or colleague question succeeds. Carries the trusted refId and colleague identity so the desktop
// chat attaches the later reply back onto the originating message without scanning truncated output.
// Because `text` equals `${provider} · ${kind}` with no tone/presentation/failure, older builds,
// mobile clients, handoff readers, and host row caps treat it as an invisible zero-height event.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type {
  AgentJournalPlainStatusItem,
  AgentJournalStatusItem
} from '../agent-session/journal/agent-session-journal-types'
import type { NativeChatMessage, NativeChatTextBlock } from '../native-chat/native-chat-types'
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'

export const COLLEAGUE_ASK_FRAME_PROVIDER = 'orca' as const
export const COLLEAGUE_ASK_FRAME_KIND = 'pelago-colleague-ask.v1' as const
export const COLLEAGUE_ASK_FRAME_TEXT = `${COLLEAGUE_ASK_FRAME_PROVIDER} \u00b7 ${COLLEAGUE_ASK_FRAME_KIND}`
export const COLLEAGUE_ASK_TITLE_MAX_CHARS = 200

export type PelagoColleagueAskKind = 'delegation' | 'question' | 'handoff'

export type PelagoColleagueAskNotice = Readonly<{
  refId: string
  kind: PelagoColleagueAskKind
  colleagueBotId: string
  colleagueName: string
  title: string
  batchId?: string
  sentAt?: number
}>

export const PelagoColleagueAskNoticeSchema = lazyZodSchema(() =>
  z.object({
    refId: z.string().min(1).max(200),
    kind: z.enum(['delegation', 'question', 'handoff']),
    colleagueBotId: z.string().min(1).max(200),
    colleagueName: z.string().min(1).max(200),
    title: z.string().max(COLLEAGUE_ASK_TITLE_MAX_CHARS),
    batchId: z.string().min(1).max(200).optional(),
    sentAt: z.number().finite().optional()
  })
)

type FrameLike =
  | AgentJournalStatusItem['providerFrame']
  | NativeChatTextBlock['providerFrame']
  | undefined

export function colleagueAskRowId(refId: string): string {
  return `colleague-ask:${refId}`
}

export function isColleagueAskFrame(frame: FrameLike): boolean {
  return (
    frame?.provider === COLLEAGUE_ASK_FRAME_PROVIDER &&
    frame.kind === COLLEAGUE_ASK_FRAME_KIND
  )
}

export function normalizeColleagueAskNotice(
  notice: PelagoColleagueAskNotice
): PelagoColleagueAskNotice {
  return {
    refId: notice.refId.trim(),
    kind: notice.kind,
    colleagueBotId: notice.colleagueBotId.trim(),
    colleagueName: sliceAtCodeUnitLimit(notice.colleagueName.trim(), 200),
    title: sliceAtCodeUnitLimit(notice.title.trim(), COLLEAGUE_ASK_TITLE_MAX_CHARS),
    ...(notice.batchId?.trim() ? { batchId: notice.batchId.trim() } : {}),
    ...(notice.sentAt !== undefined && Number.isFinite(notice.sentAt)
      ? { sentAt: notice.sentAt }
      : {})
  }
}

export function readColleagueAskNotice(
  frame: FrameLike
): PelagoColleagueAskNotice | undefined {
  if (!isColleagueAskFrame(frame) || !frame || frame.payload.truncated) {
    return undefined
  }
  try {
    const parsed = PelagoColleagueAskNoticeSchema.safeParse(JSON.parse(frame.payload.head))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

export function colleagueAskNoticeOfMessage(
  message: Pick<NativeChatMessage, 'role' | 'blocks'>
): PelagoColleagueAskNotice | undefined {
  if (message.role !== 'system') {
    return undefined
  }
  for (const block of message.blocks) {
    if (block.type === 'text') {
      const notice = readColleagueAskNotice(block.providerFrame)
      if (notice) {
        return notice
      }
    }
  }
  return undefined
}

export function colleagueAskStatusBody(
  notice: PelagoColleagueAskNotice,
  payload: NonNullable<AgentJournalPlainStatusItem['providerFrame']>['payload']
): AgentJournalPlainStatusItem {
  void notice
  return {
    kind: 'status',
    text: COLLEAGUE_ASK_FRAME_TEXT,
    providerFrame: {
      provider: COLLEAGUE_ASK_FRAME_PROVIDER,
      kind: COLLEAGUE_ASK_FRAME_KIND,
      payload
    }
  }
}
