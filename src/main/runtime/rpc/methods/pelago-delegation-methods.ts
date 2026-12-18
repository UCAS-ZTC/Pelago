// RPC methods for Pelago hierarchical delegations (`dispatch`, `report`, `escalate`, `action`, `list`).
import {
  PelagoDelegationActionParams,
  PelagoDelegationDispatchParams,
  PelagoDelegationEscalateParams,
  PelagoDelegationListParams,
  PelagoDelegationReportParams
} from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { botTurnFor } from '../../../bots/bot-turn-for'
import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { defineMethod, InvalidArgumentError } from '../core'

function requireOwnerOrResolvedBot(
  context: Parameters<Parameters<typeof defineMethod>[0]['handler']>[1],
  params: { callerSessionId?: string; botToken?: string },
  operation: string
) {
  const resolved = resolveCallerBotFromRpc(context, params)
  if (
    resolved.isAgent &&
    !resolved.callerBot &&
    !isLocalHumanCliCaller(context, params, resolved)
  ) {
    throw new InvalidArgumentError(
      `${operation} requires the owner desktop/CLI or a verified local bot session.`
    )
  }
  return resolved
}

export const PELAGO_DELEGATION_METHODS = [
  defineMethod({
    name: 'bots.delegation.dispatch',
    permission: 'workspace',
    params: PelagoDelegationDispatchParams,
    handler: async (params, context) => {
      const { runtime } = context
      const { callerBot, verifiedSessionId } = requireOwnerOrResolvedBot(
        context,
        params,
        'bots.delegation.dispatch'
      )
      // Fail closed on Gate 1: bot callers MUST supply a verified session whose running turn acts for the owner.
      if (callerBot) {
        const turnFor = verifiedSessionId
          ? await botTurnFor(runtime, verifiedSessionId, { verifiedSessionId })
          : 'none'
        if (turnFor !== 'owner') {
          throw new InvalidArgumentError(
            'Delegations cannot be dispatched without verified owner turn provenance.'
          )
        }
      }
      runtime.pelagoOrg.armStallWatchdog()
      const routingHint =
        params.tier || params.specialty
          ? `\n\n[Pelago model hint: preferred ${[
              params.tier ? `tier=${params.tier}` : '',
              params.specialty ? `specialty=${params.specialty}` : ''
            ]
              .filter(Boolean)
              .join(
                ', '
              )}. Use \`pelago bot model run\` or \`pelago bot model switch\` if this differs from your current model.]`
          : ''
      try {
        const delegation = await runtime.pelagoOrg.supervisor.dispatch({
          issuerBot: callerBot,
          issuerSessionId: verifiedSessionId ?? null,
          toBot: params.toBot,
          title: params.title,
          body: `${params.body}${routingHint}`,
          acceptanceCriteria: params.acceptanceCriteria,
          batchId: params.batchId,
          expectedCount: params.expectedCount,
          parentDelegationId: params.parentDelegationId,
          notifyPolicy: params.notifyPolicy,
          grantScopes: params.grantScopes,
          timeoutMinutes: params.timeoutMinutes,
          maxRevisions: params.maxRevisions
        })
        return { delegation }
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),

  defineMethod({
    name: 'bots.delegation.report',
    permission: 'workspace',
    params: PelagoDelegationReportParams,
    handler: async (params, context) => {
      const { callerBot, verifiedSessionId } = requireOwnerOrResolvedBot(
        context,
        params,
        'bots.delegation.report'
      )
      try {
        let enrichedResult = params.result
        if (params.artifactIds && params.artifactIds.length > 0) {
          if (callerBot && params.delegationId) {
            const targetDelegation = await context.runtime.pelagoOrg
              .store()
              .getDelegation(params.delegationId)
            if (!targetDelegation) {
              throw new InvalidArgumentError(`Delegation not found: ${params.delegationId}`)
            }
            if (targetDelegation.assigneeBotId !== callerBot.id) {
              throw new InvalidArgumentError('Only the assigned bot can report on this delegation.')
            }
          }
          const uniqueIds = [...new Set(params.artifactIds.map((id) => id.trim()).filter(Boolean))]
          const summaries = await context.runtime.pelagoArtifacts.getManySummaries(uniqueIds)
          const foundIds = new Set(summaries.map((s) => s.artifactId))
          const missing = uniqueIds.filter((id) => !foundIds.has(id))
          if (missing.length > 0) {
            throw new InvalidArgumentError(
              `Verified artifact(s) not found or expired: ${missing.join(', ')}`
            )
          }
          if (callerBot) {
            const foreign = summaries.filter((s) => s.producerBotId !== callerBot.id)
            if (foreign.length > 0) {
              throw new InvalidArgumentError(
                'Bots can only attach artifacts they produced to a delegation report.'
              )
            }
          }
          const totalClaims = summaries.reduce((acc, a) => acc + a.verification.totalClaims, 0)
          const groundedCount = summaries.reduce((acc, a) => acc + a.verification.groundedCount, 0)
          const ungroundedCount = summaries.reduce(
            (acc, a) => acc + a.verification.ungroundedCount,
            0
          )
          const allSchemaValid = summaries.every((a) => a.verification.schemaValid)
          const groundingRate =
            totalClaims > 0 ? Number((groundedCount / totalClaims).toFixed(4)) : 0
          const verdict =
            totalClaims === 0
              ? 'unverified'
              : ungroundedCount === 0 && allSchemaValid
                ? 'verified'
                : groundedCount > 0
                  ? 'partial'
                  : 'ungrounded'
          enrichedResult = {
            ...params.result,
            artifactIds: uniqueIds,
            verification: {
              artifactCount: summaries.length,
              totalClaims,
              groundedCount,
              ungroundedCount,
              groundingRate,
              schemaValid: allSchemaValid,
              verdict
            }
          }
        }
        const delegation = await context.runtime.pelagoOrg.supervisor.report({
          callerBot,
          callerSessionId: verifiedSessionId,
          delegationId: params.delegationId,
          summary: params.summary,
          result: enrichedResult
        })
        return { delegation }
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),

  defineMethod({
    name: 'bots.delegation.escalate',
    permission: 'workspace',
    params: PelagoDelegationEscalateParams,
    handler: async (params, context) => {
      const { callerBot, verifiedSessionId } = resolveCallerBotFromRpc(context, params)
      if (!callerBot) {
        throw new InvalidArgumentError(
          'Escalation must be called from an active bot session (caller bot not resolved).'
        )
      }
      try {
        const outcome = await context.runtime.pelagoOrg.supervisor.escalate({
          callerBot,
          callerSessionId: verifiedSessionId,
          delegationId: params.delegationId,
          reason: params.reason,
          severity: params.severity
        })
        return {
          targetBotId: outcome.targetBot?.id ?? null,
          targetBotName: outcome.targetBot?.name ?? null,
          delegation: outcome.delegation
        }
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),

  defineMethod({
    name: 'bots.delegation.action',
    permission: 'workspace',
    params: PelagoDelegationActionParams,
    handler: async (params, context) => {
      const { callerBot } = requireOwnerOrResolvedBot(context, params, 'bots.delegation.action')
      try {
        const delegation = await context.runtime.pelagoOrg.supervisor.actOnDelegation({
          callerBot,
          delegationId: params.delegationId,
          action: params.action,
          feedback: params.feedback
        })
        if (params.action === 'reject' && delegation.status === 'in_progress') {
          context.runtime.pelagoOrg.armStallWatchdog()
        }
        return { delegation }
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),

  defineMethod({
    name: 'bots.delegation.list',
    permission: 'workspace',
    params: PelagoDelegationListParams,
    handler: async (params, context) => ({
      delegations: await context.runtime.pelagoOrg.listDelegations({
        botId: params.botId,
        batchId: params.batchId,
        activeOnly: params.activeOnly,
        limit: params.limit
      })
    })
  })
] as const
