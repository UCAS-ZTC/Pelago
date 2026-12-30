// Startup recovery RPCs for Pelago Direct & SOP Pipeline sessions interrupted by an app update (W0-04).
import { randomUUID } from 'node:crypto'
import { structuredAgentSessionPayloadFingerprint } from '../../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import {
  AgentSessionUpdateRecoveryActionParams,
  AgentSessionUpdateRecoverySnapshotParams
} from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-update-recovery-params'
import {
  pruneUpdateQuitRecoverySnapshot,
  readUpdateQuitRecoverySnapshot,
  type UpdateQuitRecoverySnapshot
} from '../../../../recovery/update-quit-recovery-snapshot'
import { defineMethod } from '../../../core'
import {
  ensureStructuredHostInstalled,
  requireStructuredHost,
  structuredCallerFor
} from '../creation/structured-agent-session-gate'
import { structuredAgentsReadBy } from '../structured-agent-session-policy'

export type UpdateRecoveryDirectResumeItem = {
  sessionId: string
  resumed: boolean
  error?: string
}

export type UpdateRecoveryPipelineResumeItem = {
  runId: string
  resumed: boolean
  error?: string
}

export type UpdateRecoveryResumeResult = {
  directResults: UpdateRecoveryDirectResumeItem[]
  pipelineResults: UpdateRecoveryPipelineResumeItem[]
  snapshot: UpdateQuitRecoverySnapshot | null
}

const UPDATE_RESUME_CONTINUATION_PROMPT =
  'Continue the previous task that was interrupted when Pelago restarted for an update. Review what was already completed before repeating any side-effecting step.'

export const STRUCTURED_AGENT_SESSION_UPDATE_RECOVERY_METHODS = [
  defineMethod({
    name: 'agentSession.updateRecoverySnapshot',
    permission: 'workspace',
    params: AgentSessionUpdateRecoverySnapshotParams,
    handler: async (_params, ctx): Promise<{ snapshot: UpdateQuitRecoverySnapshot | null }> => {
      await ctx.runtime?.structuredAgentSessionLaunchContinuation?.waitForReservationIfStarted?.()
      const snapshot = await readUpdateQuitRecoverySnapshot()
      return { snapshot }
    }
  }),
  defineMethod({
    name: 'agentSession.updateRecoveryDismiss',
    permission: 'workspace',
    params: AgentSessionUpdateRecoveryActionParams,
    handler: async (params): Promise<{ ok: true; snapshot: UpdateQuitRecoverySnapshot | null }> => {
      const clearAll = params.sessionIds === undefined && params.runIds === undefined
      const snapshot = await pruneUpdateQuitRecoverySnapshot({
        sessionIds: params.sessionIds,
        runIds: params.runIds,
        clearAll
      })
      return { ok: true, snapshot }
    }
  }),
  defineMethod({
    name: 'agentSession.updateRecoveryResume',
    permission: 'workspace',
    params: AgentSessionUpdateRecoveryActionParams,
    handler: async (params, ctx): Promise<UpdateRecoveryResumeResult> => {
      const current = await readUpdateQuitRecoverySnapshot()
      if (!current) {
        return { directResults: [], pipelineResults: [], snapshot: null }
      }
      const wantedSessions = params.sessionIds ? new Set(params.sessionIds) : null
      const wantedRuns = params.runIds ? new Set(params.runIds) : null
      const targetDirect = current.directSessions.filter(
        (entry) => wantedSessions === null || wantedSessions.has(entry.sessionId)
      )
      const targetPipelines = current.pipelineRuns.filter(
        (entry) => wantedRuns === null || wantedRuns.has(entry.runId)
      )

      const directResults: UpdateRecoveryDirectResumeItem[] = []
      const resumedSessionIds: string[] = []
      if (targetDirect.length > 0) {
        await ensureStructuredHostInstalled(ctx)
        const host = requireStructuredHost(ctx)
        const caller = structuredCallerFor(ctx)
        const audience = structuredAgentsReadBy(ctx, host.knownAgentIds())

        for (const entry of targetDirect) {
          try {
            // Prefer the host's native restart-resume offer when one exists for this Direct session.
            const restartAction = await host.restartResume.continueAfterRestart(
              [entry.sessionId],
              caller.callerKey,
              audience
            )
            const continuedViaOffer = restartAction.continued.some(
              (item) =>
                item.sessionId === entry.sessionId &&
                (item.outcome === 'continued' || item.outcome === 'pending')
            )
            if (continuedViaOffer) {
              directResults.push({ sessionId: entry.sessionId, resumed: true })
              resumedSessionIds.push(entry.sessionId)
              continue
            }
            const record = host.deps.store.getConversation(entry.sessionId)
            if (!record) {
              directResults.push({
                sessionId: entry.sessionId,
                resumed: false,
                error: 'Session record no longer exists.'
              })
              continue
            }
            const body = {
              kind: 'message' as const,
              role: 'user' as const,
              state: 'completed' as const,
              blocks: [{ type: 'text' as const, text: UPDATE_RESUME_CONTINUATION_PROMPT }]
            }
            const sendResult = await host.send(caller, {
              envelope: {
                sessionId: entry.sessionId,
                clientOperationId: `update-resume-${randomUUID()}`,
                expectedRuntimeFence: record.currentFence,
                payloadFingerprint: structuredAgentSessionPayloadFingerprint({
                  method: 'agentSession.send',
                  sessionId: entry.sessionId,
                  fields: { body }
                })
              },
              body,
              ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {})
            })
            if (sendResult.ok) {
              directResults.push({ sessionId: entry.sessionId, resumed: true })
              resumedSessionIds.push(entry.sessionId)
            } else {
              directResults.push({
                sessionId: entry.sessionId,
                resumed: false,
                error: sendResult.refusal.message
              })
            }
          } catch (error) {
            directResults.push({
              sessionId: entry.sessionId,
              resumed: false,
              error: error instanceof Error ? error.message : String(error)
            })
          }
        }
      }

      const pipelineResults: UpdateRecoveryPipelineResumeItem[] = []
      const resumedRunIds: string[] = []
      if (targetPipelines.length > 0) {
        const engine = ctx.runtime.pelagoPipelines.engine
        await engine.recoverInterruptedRuns().catch(() => 0)
        for (const entry of targetPipelines) {
          try {
            const resumed = await engine.resumeRun(entry.runId, 'Resumed after Pelago update')
            if (resumed) {
              pipelineResults.push({ runId: entry.runId, resumed: true })
              resumedRunIds.push(entry.runId)
            } else {
              pipelineResults.push({
                runId: entry.runId,
                resumed: false,
                error: 'Pipeline run was not found or is already finished.'
              })
            }
          } catch (error) {
            pipelineResults.push({
              runId: entry.runId,
              resumed: false,
              error: error instanceof Error ? error.message : String(error)
            })
          }
        }
      }

      const snapshot = await pruneUpdateQuitRecoverySnapshot({
        sessionIds: resumedSessionIds,
        runIds: resumedRunIds
      })
      return { directResults, pipelineResults, snapshot }
    }
  })
]
