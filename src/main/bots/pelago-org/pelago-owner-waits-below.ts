// A task whose own employee waits for nobody may still stand still because something below it waits for the owner.
// The owner looks at the task they gave, so it says so there.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoDelegationLiveProgress,
  PelagoDelegationQuestionRecord
} from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import { fillOverviewCopy } from './pelago-company-overview-copy'

export type OpenWaits = {
  tasks: readonly PelagoDelegationRecord[]
  questions: readonly PelagoDelegationQuestionRecord[]
  proposals: readonly PelagoGovernanceProposalRecord[]
}

export const OWNER_WAITS_BELOW_WORDS: Record<PelagoDigestLocale, Record<'approval' | 'owner_answer', string>> = {
  en: { approval: '{{name}} waits for your approval', owner_answer: '{{name}} waits for your answer' },
  zh: { approval: '{{name}} 等你审批', owner_answer: '{{name}} 等你回答' },
  'zh-Hant': { approval: '{{name}} 等你審批', owner_answer: '{{name}} 等你回答' }
}

const asksOwner = (question: PelagoDelegationQuestionRecord): boolean =>
  question.status === 'open' && question.currentTargetBotId === null
const needsOwner = (proposal: PelagoGovernanceProposalRecord): boolean =>
  proposal.status === 'pending' && (proposal.approverBotId ?? null) === null

/** The request of each task its card names; what waits for the owner comes before what a manager decides. */
export function openProposalByTask(
  proposals: readonly PelagoGovernanceProposalRecord[]
): Map<string, PelagoGovernanceProposalRecord> {
  const byTask = new Map<string, PelagoGovernanceProposalRecord>()
  for (const proposal of proposals) {
    const known = proposal.delegationId ? byTask.get(proposal.delegationId) : undefined
    if (proposal.delegationId && (!known || (needsOwner(proposal) && !needsOwner(known)))) {
      byTask.set(proposal.delegationId, proposal)
    }
  }
  return byTask
}

/** For each task above one that waits for the owner: what its card says. The nearest one below is named. */
export function ownerWaitsBelow(
  { tasks, questions, proposals }: OpenWaits,
  botNameById: ReadonlyMap<string, string>,
  locale: PelagoDigestLocale
): Map<string, Omit<PelagoDelegationLiveProgress, 'elapsedMs'>> {
  const taskById = new Map(tasks.map((task) => [task.delegationId, task]))
  const nearest = new Map<string, { level: number; progress: Omit<PelagoDelegationLiveProgress, 'elapsedMs'> }>()
  const note = (delegationId: string | null, kind: 'approval' | 'owner_answer', since: number): void => {
    const waiting = delegationId ? taskById.get(delegationId) : undefined
    if (!waiting) {
      return
    }
    const name = botNameById.get(waiting.assigneeBotId) ?? waiting.assigneeBotId
    const seen = new Set([waiting.delegationId])
    let above = waiting.parentDelegationId
    for (let level = 1; above && !seen.has(above); level += 1) {
      seen.add(above)
      const known = nearest.get(above)
      if (!known || known.level > level) {
        nearest.set(above, {
          level,
          progress: {
            note: fillOverviewCopy(OWNER_WAITS_BELOW_WORDS[locale][kind], { name }),
            updatedAt: since,
            source: kind === 'approval' ? 'waiting_approval' : 'waiting_answer',
            waitingOnKind: kind,
            waitingOnBotId: null,
            waitingOnName: null,
            waitingBelowName: name,
            waitingSinceAt: since
          }
        })
      }
      above = taskById.get(above)?.parentDelegationId ?? null
    }
  }
  for (const question of questions.filter(asksOwner)) {
    note(question.delegationId, 'owner_answer', question.createdAt)
  }
  for (const proposal of proposals.filter(needsOwner)) {
    note(proposal.delegationId, 'approval', proposal.createdAt)
  }
  return new Map([...nearest].map(([id, { progress }]) => [id, progress]))
}
