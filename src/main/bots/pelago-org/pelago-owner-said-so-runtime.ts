// Runtime adapter wiring `pelago-owner-said-so` against the live OrcaRuntimeService and journal host.
import { isActiveAutomationTrialSession } from '../../automations/run-history/automation-run-result-registry'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  checkOwnerSaidSo,
  readLatestOwnerMatterTitle,
  type OwnerSaidSoCheckInput,
  type OwnerSaidSoDeps
} from './pelago-owner-said-so'
import type { OwnerSaidSoApproval } from './pelago-owner-said-so-rules'

export function runtimeOwnerSaidSoDeps(runtime: OrcaRuntimeService): OwnerSaidSoDeps {
  return {
    readJournal: async (sid) => {
      const host = getStructuredAgentSessionHost()
      return host ? host.journalReads(sid) : null
    },
    findActiveDelegation: (sid) =>
      runtime.pelagoOrg.findActiveDelegationForSession(sid).catch(() => null),
    getDelegation: (delegationId) =>
      runtime.pelagoOrg.store().getDelegation(delegationId).catch(() => null),
    listAnsweredDelegationQuestions: async (sid) => {
      try {
        const store = runtime.pelagoOrg.store()
        const bySession = await store
          .listDelegationQuestions({
            askerSessionId: sid,
            status: 'answered',
            limit: 10
          })
          .catch(() => [])
        const active = await runtime.pelagoOrg.findActiveDelegationForSession(sid).catch(() => null)
        const byDelegation = active
          ? await store
              .listDelegationQuestions({
                delegationId: active.delegationId,
                status: 'answered',
                limit: 10
              })
              .catch(() => [])
          : []
        const seen = new Set<string>()
        return [...bySession, ...byDelegation].filter((q) => {
          if (seen.has(q.questionId)) {
            return false
          }
          seen.add(q.questionId)
          return true
        })
      } catch {
        return []
      }
    }
  }
}

export function checkRuntimeOwnerSaidSo(
  runtime: OrcaRuntimeService,
  input: OwnerSaidSoCheckInput
): Promise<OwnerSaidSoApproval | null> {
  if (isActiveAutomationTrialSession(input.sessionId)) {
    return Promise.resolve(null)
  }
  return checkOwnerSaidSo(input, runtimeOwnerSaidSoDeps(runtime))
}

export function readRuntimeOwnerMatterTitle(
  runtime: OrcaRuntimeService,
  sessionId: string
): Promise<string | null> {
  return readLatestOwnerMatterTitle(sessionId, runtimeOwnerSaidSoDeps(runtime))
}
