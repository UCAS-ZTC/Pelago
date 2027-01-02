// How a delegation stands in the run history: its outcome, and whose answer it waits for.
import type { UnifiedRunOutcome, UnifiedRunWaitingFor } from '../../../shared/automations/unified-run-history'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isDelegationOpen } from '../../../shared/ztc-bots/pelago-delegation-in-progress'
import {
  delegationAsksOwner,
  delegationNeedsOwner,
  isTaskInTrouble,
  isTroubleOpen
} from '../../../shared/ztc-bots/pelago-owner-attention'
import { wasClosedWhileBlocked } from '../../bots/pelago-org/pelago-delegation-work-time'

export type TextScrubber = (text: string) => string

export function cleanUnifiedText(text: string | null | undefined, scrub: TextScrubber): string | null {
  if (!text) {
    return null
  }
  const trimmed = scrub(text).trim()
  return trimmed ? trimmed.slice(0, 320) : null
}

export function mapDelegationOutcomeAndWait(
  del: PelagoDelegationRecord,
  botNameById: ReadonlyMap<string, string>,
  scrub: TextScrubber,
  now: number,
  isToResume: boolean
): { outcome: UnifiedRunOutcome; waitingFor?: UnifiedRunWaitingFor } {
  const issuerName = del.issuerBotId
    ? (cleanUnifiedText(botNameById.get(del.issuerBotId) ?? del.issuerBotId, scrub) ?? del.issuerBotId)
    : null
  if (isToResume && isDelegationOpen(del)) {
    const botId = del.assigneeBotId
    // Nobody works on it, so it counts neither as in progress nor as an end.
    return {
      outcome: 'unspecified',
      waitingFor: { kind: 'resume', botId, botName: cleanUnifiedText(botNameById.get(botId) ?? botId, scrub) ?? botId }
    }
  }
  switch (del.status) {
    case 'accepted':
      return { outcome: wasClosedWhileBlocked(del) ? 'failed' : 'done' }
    case 'assigned':
    case 'in_progress':
      return { outcome: 'running' }
    case 'rejected':
      return { outcome: del.settledAt === null ? 'running' : 'failed' }
    case 'submitted':
    case 'escalated':
    case 'stalled':
      // Home asks the same question, so a task waits for the owner here exactly when it does there.
      if (delegationAsksOwner(del, now)) {
        return { outcome: 'needs_owner' }
      }
      if (isTaskInTrouble(del) && !isTroubleOpen(del)) {
        return { outcome: 'failed' }
      }
      if (del.issuerBotId === null || delegationNeedsOwner(del, now)) {
        return { outcome: 'nothing_to_do' }
      }
      return {
        outcome: 'running',
        waitingFor: {
          kind: del.status === 'submitted' ? 'review' : 'handle',
          botId: del.issuerBotId,
          botName: issuerName!
        }
      }
    case 'failed':
      return { outcome: 'failed' }
    case 'canceled':
      return { outcome: 'stopped' }
  }
}
