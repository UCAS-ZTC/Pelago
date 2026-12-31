// Appends a wordless `pelago-colleague-ask.v1` status row into the asking employee's current turn
// when a delegation or peer question succeeds. Never fails or blocks the caller; skips group rooms.
import { isBotGroupMemberSession } from '../../../shared/bots/bot-group'
import {
  colleagueAskRowId,
  colleagueAskStatusBody,
  normalizeColleagueAskNotice,
  type PelagoColleagueAskNotice
} from '../../../shared/ztc-bots/pelago-colleague-ask-row'
import {
  boundPayload,
  PROVIDER_FRAME_PAYLOAD_LIMITS
} from '../../native-chat/agent-session-journal/item-lifecycle/journal-payload-bounds'
import { appendOrcaChatCard } from '../../runtime/orca-chat-card'

export function appendColleagueAskRow(
  sessionId: string | null | undefined,
  notice: PelagoColleagueAskNotice
): Promise<boolean> {
  if (!sessionId?.trim() || isBotGroupMemberSession(sessionId)) {
    return Promise.resolve(false)
  }
  const normalized = normalizeColleagueAskNotice(notice)
  if (!normalized.refId || !normalized.colleagueBotId || !normalized.colleagueName) {
    return Promise.resolve(false)
  }
  const payload = boundPayload(JSON.stringify(normalized), PROVIDER_FRAME_PAYLOAD_LIMITS)
  return appendOrcaChatCard(
    sessionId,
    {
      messageId: colleagueAskRowId(normalized.refId),
      body: colleagueAskStatusBody(normalized, payload)
    },
    'recording a colleague ask in its chat'
  )
}

/** Records a newly dispatched delegation in the issuing employee's active chat turn (best-effort). */
export async function recordDelegationColleagueAsk(
  recordColleagueAsk: ((sessionId: string, notice: PelagoColleagueAskNotice) => Promise<unknown> | void) | undefined,
  issuerBotPresent: boolean,
  active: { delegationId: string; issuerSessionId: string | null; title: string; batchId: string | null },
  target: { id: string; name: string },
  sentAt: number
): Promise<void> {
  if (!recordColleagueAsk || !issuerBotPresent || !active.issuerSessionId) {
    return
  }
  await Promise.resolve(
    recordColleagueAsk(active.issuerSessionId, {
      refId: active.delegationId,
      kind: 'delegation',
      colleagueBotId: target.id,
      colleagueName: target.name,
      title: active.title,
      ...(active.batchId ? { batchId: active.batchId } : {}),
      sentAt
    })
  ).catch(() => undefined)
}
