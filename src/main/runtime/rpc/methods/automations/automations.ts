import '../../../../../shared/remote-runtime/protocol/protocol-version'
import { AUTOMATION_OWNER_FENCING_RUNTIME_CAPABILITY } from '../../../../../shared/automations/automation-runtime-capabilities'
import type { AutomationOwnerPrecondition } from '../../../../../shared/automations/ownership/automation-owner-precondition'
import { remoteRpcContentBudget } from '../../../../../shared/remote-runtime/rpc/remote-rpc-content-budget'
import { defineMethod, type RpcContext } from '../../core'
import { assertAutomationMutationCaller } from './automation-caller-auth'
import { filterAndEnrichAutomationList } from './automation-list-bot-scope'
import { previewAutomationRunsPage } from './automation-runs-preview-page'
import {
  AutomationCreate,
  AutomationId,
  AutomationList,
  AutomationRunCancel,
  AutomationRunNow,
  AutomationRuns,
  AutomationUpdate
} from '../../../../../shared/rpc-contract/automations/automation-params'
import {
  readShownRuns,
  withShownLastRuns
} from '../../../../automations/unified-runs/unified-run-answered'
import { summarizeTodayAutomationRuns } from '../../../../../shared/automations/history/automation-run-outcome'
import {
  createAutomationWithLimitGovernance,
  updateAutomationWithLimitGovernance
} from './automation-limit-mutation-split'
import { AUTOMATION_OUTCOME_METHODS } from './automation-outcome-methods'
import { AUTOMATION_TRIAL_AND_MERGE_METHODS } from './automation-trial-and-merge-methods'
import { AUTOMATION_UNIFIED_RUNS_METHODS } from './automation-unified-runs-methods'
import { deleteAutomationRecordingCancelledWait } from '../../../../bots/bot-wait-cancel'
import { automationForClient, readsGoogleRules } from '../../google-rules-for-client'
import { targetInCallerChat } from './runs-in-caller-chat'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import { sanitizePelagoUserText } from '../../../../../shared/i18n/pelago-brand-copy'
import { onceClaimed } from '../../../../../shared/automation-once'

/** Stored errors keep the wording older builds wrote; callers read the product's name. */
function withProductName(run: AutomationRun): AutomationRun {
  return run.error ? { ...run, error: sanitizePelagoUserText(run.error) } : run
}

function mutationOwner(
  id: string,
  expectedOwner: AutomationOwnerPrecondition | undefined,
  context: RpcContext
): AutomationOwnerPrecondition | undefined {
  if (
    expectedOwner ||
    context.clientCapabilities === undefined ||
    context.clientCapabilities.includes(AUTOMATION_OWNER_FENCING_RUNTIME_CAPABILITY)
  ) {
    return expectedOwner
  }
  // Legacy clients cannot echo owner metadata, so snapshot it at the RPC boundary.
  return context.runtime.automationOwnerPrecondition(id) ?? undefined
}

/** Waits whose one run has started: each is deleted once that run finishes, not waiting meanwhile. */
function firedWaits(
  runtime: Pick<RpcContext['runtime'], 'listAutomationRunsByAutomation'>,
  automations: readonly Automation[]
): string[] {
  const waits = automations.filter((automation) => automation.once).map(({ id }) => id)
  if (waits.length === 0) {
    return []
  }
  try {
    const runs = runtime.listAutomationRunsByAutomation(waits)
    return waits.filter((id) => onceClaimed(runs.get(id) ?? []))
  } catch {
    // Unreadable run history must not fail the list; its waits read as before.
    return []
  }
}

export const AUTOMATION_METHODS = [
  defineMethod({
    name: 'automation.list',
    permission: 'workspace',
    params: AutomationList,
    // The projection retains `automations`, so old clients ignore the added owner metadata.
    handler: async (params, context) => {
      const listed = context.runtime.listAutomationsForScope(
        params.selector ? { selector: params.selector } : {}
      )
      const scoped = await filterAndEnrichAutomationList(listed, params, context)
      const fired = firedWaits(context.runtime, scoped.automations)
      const scopedById = new Map(scoped.automations.map((entry) => [entry.id, entry]))
      const shown = await readShownRuns(context.runtime)
      const allRuns = (() => {
        try {
          return context.runtime
            .listAutomationRuns()
            .filter((run) => scopedById.has(run.automationId))
            .map((run) => shown(run, scopedById.get(run.automationId)))
        } catch {
          return undefined
        }
      })()
      const todaySummary = allRuns && summarizeTodayAutomationRuns(allRuns)
      return {
        ...scoped,
        items: withShownLastRuns(scoped.items, allRuns ?? []),
        ...(readsGoogleRules(context)
          ? {}
          : {
              automations: scoped.automations.map((entry) => ({
                ...automationForClient(entry, context),
                botName: entry.botName ?? null
              }))
            }),
        ...(fired.length > 0 ? { firedWaits: fired } : {}),
        ...(todaySummary ? { todaySummary } : {})
      }
    }
  }),
  defineMethod({
    name: 'automation.show',
    permission: 'workspace',
    params: AutomationId,
    // Return optional owner metadata for CLI mutations; older hosts omit it and older clients ignore it.
    handler: (params, context) => {
      const { runtime } = context
      const automation = automationForClient(
        runtime.showAutomation(params.id, params.expectedOwner),
        context
      )
      const owner = runtime.automationOwnerPrecondition(params.id)
      return owner ? { automation, owner } : { automation }
    }
  }),
  defineMethod({
    name: 'automation.create',
    permission: 'workspace',
    params: AutomationCreate,
    handler: async (
      { callerSessionId, runsInDefault, waitInCallerChat, trial, reason, ...params },
      context
    ) => {
      const caller = assertAutomationMutationCaller(context, {
        action: 'create',
        callerSessionId,
        hasBotTarget: params.bot !== undefined,
        targetBotId: params.bot?.botId,
        repeats: !params.once
      })
      const bot =
        params.bot &&
        (runsInDefault ||
          (params.once && (waitInCallerChat || (params.bot.runsIn === 'chat' && !params.bot.chat))))
          ? await targetInCallerChat(context.runtime, caller, params.bot, Boolean(params.once))
          : params.bot
      return createAutomationWithLimitGovernance({
        context,
        caller,
        createInput: { ...params, bot },
        trial,
        reason
      })
    }
  }),
  defineMethod({
    name: 'automation.update',
    permission: 'workspace',
    params: AutomationUpdate,
    handler: async (params, context) => {
      const expectedOwner = mutationOwner(params.id, params.expectedOwner, context)
      const caller = assertAutomationMutationCaller(context, {
        action: 'update',
        callerSessionId: params.callerSessionId,
        automationId: params.id,
        expectedOwner,
        hasBotTarget: params.updates.bot !== undefined,
        targetBotId: params.updates.bot?.botId ?? null
      })
      return updateAutomationWithLimitGovernance({
        context,
        caller,
        id: params.id,
        updates: params.updates,
        expectedOwner,
        destination: params.destination,
        expectedWorkspaceMode: params.expectedWorkspaceMode,
        trial: params.trial,
        reason: params.reason
      })
    }
  }),
  defineMethod({
    name: 'automation.delete',
    permission: 'workspace',
    params: AutomationId,
    handler: async (params, context) => {
      const expectedOwner = mutationOwner(params.id, params.expectedOwner, context)
      assertAutomationMutationCaller(context, {
        action: 'delete',
        automationId: params.id,
        expectedOwner
      })
      return deleteAutomationRecordingCancelledWait(context.runtime, params.id, expectedOwner)
    }
  }),
  defineMethod({
    name: 'automation.runNow',
    permission: 'workspace',
    params: AutomationRunNow,
    handler: async (params, context) => {
      const expectedOwner = mutationOwner(params.id, params.expectedOwner, context)
      assertAutomationMutationCaller(context, {
        action: 'runNow',
        automationId: params.id,
        expectedOwner
      })
      return {
        run: await context.runtime.runAutomationNow(
          params.id,
          expectedOwner,
          params.allowOverlap ? { allowOverlap: true } : undefined
        )
      }
    }
  }),
  defineMethod({
    name: 'automation.cancelRun',
    permission: 'workspace',
    params: AutomationRunCancel,
    handler: async (params, context) => {
      const expectedOwner = mutationOwner(params.automationId, params.expectedOwner, context)
      assertAutomationMutationCaller(context, {
        action: 'cancelRun',
        automationId: params.automationId,
        expectedOwner
      })
      return {
        run: await context.runtime.cancelAutomationRun(
          params.automationId,
          params.runId,
          expectedOwner
        )
      }
    }
  }),
  defineMethod({
    name: 'automation.runs',
    permission: 'workspace',
    params: AutomationRuns,
    handler: async (params, { runtime, requestId }) => {
      const shown = await readShownRuns(runtime)
      const automations = new Map(
        (runtime.listAutomations?.() ?? []).map((entry) => [entry.id, entry])
      )
      const asShown = (run: AutomationRun): AutomationRun =>
        withProductName(shown(run, automations.get(run.automationId)))
      if (params.runId !== undefined) {
        if (!params.automationId) {
          throw new Error('A run id requires an automation id.')
        }
        return {
          run: asShown(
            runtime.showAutomationRun(params.automationId, params.runId, params.expectedOwner)
          )
        }
      }
      if (params.preview) {
        const page = runtime.listAutomationRunsPage(
          params.automationId,
          params.expectedOwner,
          params.limit,
          params.cursor
        )
        return previewAutomationRunsPage(
          { ...page, runs: page.runs.map(asShown) },
          remoteRpcContentBudget(requestId ?? '')
        )
      }
      if (params.limit !== undefined || params.cursor !== undefined) {
        const page = runtime.listAutomationRunsPage(
          params.automationId,
          params.expectedOwner,
          params.limit,
          params.cursor
        )
        return { ...page, runs: page.runs.map(asShown) }
      }
      return {
        runs: runtime
          .listAutomationRuns(params.automationId, params.expectedOwner)
          .map(asShown)
      }
    }
  }),
  ...AUTOMATION_OUTCOME_METHODS,
  ...AUTOMATION_TRIAL_AND_MERGE_METHODS,
  ...AUTOMATION_UNIFIED_RUNS_METHODS
]
