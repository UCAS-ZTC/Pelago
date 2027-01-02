// RPC methods for Pelago hierarchical delegations (`dispatch`, `report`, `escalate`, `action`, `list`).
import {
  PelagoDelegationActionParams,
  PelagoDelegationDispatchParams,
  PelagoDelegationEscalateParams,
  PelagoDelegationListParams,
  PelagoDelegationReportParams
} from '../../../../shared/ztc-bots/pelago-delegation-contract'
import { botTurnFor } from '../../../bots/bot-turn-for'
import { DelegationReportCorrectedError } from '../../../bots/pelago-org/pelago-delegation-accept-seen'
import { DelegationOpenPartsError } from '../../../bots/pelago-org/pelago-matter-open-parts'
import { enrichDelegationReportResult } from '../../../bots/pelago-org/pelago-delegation-report-enrichment'
import { enrichDelegationsWithLiveProgress } from '../../../bots/pelago-org/pelago-delegation-live-progress'
import { agreementsAbout } from '../../../bots/pelago-org/pelago-agreement-list'
import { tasksVisibleTo } from '../../../bots/pelago-org/pelago-delegation-order'
import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertNonBrowserNonPluginCaller } from './bots-caller-gates'
import { collectStops, PELAGO_DELEGATION_STOP_METHODS } from './pelago-delegation-stop-methods'
import { PELAGO_DELEGATION_QUESTION_METHODS } from './pelago-delegation-question-methods'

function requireOwnerOrResolvedBot(
  context: Parameters<Parameters<typeof defineMethod>[0]['handler']>[1],
  params: { callerSessionId?: string; botToken?: string },
  operation: string,
  allowLocalHumanCli = false
) {
  assertNonBrowserNonPluginCaller(
    context,
    `${operation} requires the owner desktop or a verified local bot session.`
  )
  const resolved = resolveCallerBotFromRpc(context, params)
  if (
    resolved.isAgent &&
    !resolved.callerBot &&
    (!allowLocalHumanCli || !isLocalHumanCliCaller(context, params, resolved))
  ) {
    throw new InvalidArgumentError(
      allowLocalHumanCli
        ? `${operation} requires the owner desktop/CLI or a verified local bot session.`
        : `${operation} must be done in Pelago on the desktop host (or from a verified local bot session), not from the command line.`
    )
  }
  return resolved
}

async function assertActiveOwnerBotCaller(
  runtime: Parameters<typeof botTurnFor>[0],
  callerBot: { id: string; name: string; paused?: boolean } | null,
  verifiedSessionId: string | undefined,
  operation: string
): Promise<void> {
  if (!callerBot) {
    return
  }
  if (callerBot.paused) {
    throw new InvalidArgumentError(
      `Paused bot "${callerBot.name}" cannot call ${operation}.`
    )
  }
  const turnFor = verifiedSessionId
    ? await botTurnFor(runtime, verifiedSessionId, { verifiedSessionId })
    : 'none'
  if (turnFor !== 'owner') {
    throw new InvalidArgumentError(
      `${operation} requires verified owner turn provenance (blocked for external triggers).`
    )
  }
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
      // Fail closed on Gate 1: bot callers MUST be unpaused with verified owner turn provenance.
      await assertActiveOwnerBotCaller(
        runtime,
        callerBot,
        verifiedSessionId,
        'bots.delegation.dispatch'
      )
      runtime.pelagoOrg.armStallWatchdog()
      try {
        const delegation = await runtime.pelagoOrg.supervisor.dispatch({
          issuerBot: callerBot,
          issuerSessionId: verifiedSessionId ?? null,
          toBot: params.toBot,
          title: params.title,
          body: params.body,
          acceptanceCriteria: params.acceptanceCriteria,
          batchId: params.batchId,
          expectedCount: params.expectedCount,
          parentDelegationId: params.parentDelegationId,
          after: params.after,
          notifyPolicy: params.notifyPolicy,
          grantScopes: params.grantScopes,
          timeoutMinutes: params.timeoutMinutes,
          maxRevisions: params.maxRevisions,
          tier: params.tier,
          specialty: params.specialty,
          taskKind: params.taskKind,
          sharedFiles: params.sharedFiles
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
      await assertActiveOwnerBotCaller(
        context.runtime,
        callerBot,
        verifiedSessionId,
        'bots.delegation.report'
      )
      try {
        const enrichedResult = await enrichDelegationReportResult({
          runtime: context.runtime,
          callerBot,
          verifiedSessionId,
          delegationId: params.delegationId,
          result: params.result,
          artifactIds: params.artifactIds,
          deliverablePaths: params.deliverablePaths,
          checks: params.checks
        })
        const delegation = await context.runtime.pelagoOrg.supervisor.report({
          callerBot,
          callerSessionId: verifiedSessionId,
          delegationId: params.delegationId,
          summary: params.summary,
          result: enrichedResult,
          correctionNote: params.correctionNote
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
      assertNonBrowserNonPluginCaller(
        context,
        'Escalation must be called from an active bot session (caller bot not resolved).'
      )
      const { callerBot, verifiedSessionId } = resolveCallerBotFromRpc(context, params)
      if (!callerBot) {
        throw new InvalidArgumentError(
          'Escalation must be called from an active bot session (caller bot not resolved).'
        )
      }
      await assertActiveOwnerBotCaller(
        context.runtime,
        callerBot,
        verifiedSessionId,
        'bots.delegation.escalate'
      )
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
          delegation: outcome.delegation,
          ...(outcome.redirectedToNeedsOwner ? { redirectedToNeedsOwner: true } : {}),
          ...(outcome.message ? { message: outcome.message } : {})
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
      const { callerBot, verifiedSessionId } = requireOwnerOrResolvedBot(
        context,
        params,
        'bots.delegation.action'
      )
      await assertActiveOwnerBotCaller(
        context.runtime,
        callerBot,
        verifiedSessionId,
        'bots.delegation.action'
      )
      const { stops, onStopped } = collectStops()
      try {
        if (params.batchId) {
          if (params.action !== 'accept') {
            throw new InvalidArgumentError('Batch action is only supported for "accept".')
          }
          const batch = await context.runtime.pelagoOrg.supervisor.acceptBatch({
            callerBot,
            batchId: params.batchId,
            feedback: params.feedback,
            note: params.note,
            openParts: params.openParts,
            onStopped
          })
          return { batch, ...(stops.length > 0 ? { stops } : {}) }
        }
        const delegation = await context.runtime.pelagoOrg.supervisor.actOnDelegation({
          callerBot,
          ...(verifiedSessionId ? { callerSessionId: verifiedSessionId } : {}),
          delegationId: params.delegationId!,
          action: params.action,
          feedback: params.feedback,
          note: params.note,
          reportVersion: params.reportVersion,
          openParts: params.openParts,
          onStopped
        })
        if (params.action === 'reject' && delegation.status === 'in_progress') {
          context.runtime.pelagoOrg.armStallWatchdog()
        }
        return { delegation, ...(stops[0] ? { stop: stops[0] } : {}) }
      } catch (error) {
        const isTold = error instanceof DelegationReportCorrectedError || error instanceof DelegationOpenPartsError
        throw isTold ? error : new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),

  defineMethod({
    name: 'bots.delegation.list',
    permission: 'workspace',
    params: PelagoDelegationListParams,
    handler: async (params, context) => {
      const { callerBot, verifiedSessionId } = requireOwnerOrResolvedBot(
        context,
        params,
        'bots.delegation.list',
        true
      )
      await assertActiveOwnerBotCaller(
        context.runtime,
        callerBot,
        verifiedSessionId,
        'bots.delegation.list'
      )
      const all = await context.runtime.pelagoOrg.listDelegations({
        botId: params.botId,
        batchId: params.batchId,
        activeOnly: params.activeOnly,
        limit: callerBot ? Math.max(params.limit ?? 50, 200) : params.limit
      })
      if (!callerBot) {
        const enriched = await enrichDelegationsWithLiveProgress(context.runtime, all).catch(
          () => all
        )
        return { delegations: enriched }
      }
      const bots = context.runtime.bots?.list?.() ?? []
      const departments = context.runtime.pelagoOrg.listDepartments
        ? await context.runtime.pelagoOrg.listDepartments().catch(() => [])
        : []
      const scoped = tasksVisibleTo(callerBot.id, all, bots, departments)
      const limited = params.limit ? scoped.slice(0, params.limit) : scoped
      const enriched = await enrichDelegationsWithLiveProgress(context.runtime, limited).catch(
        () => limited
      )
      const { agreements } = await agreementsAbout(() => context.runtime.pelagoOrg.store(), limited)
      return {
        delegations: enriched,
        ...(agreements.length > 0 ? { agreements } : {})
      }
    }
  }),
  ...PELAGO_DELEGATION_STOP_METHODS,
  ...PELAGO_DELEGATION_QUESTION_METHODS
] as const
