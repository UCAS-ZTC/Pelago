// Runtime service bridge powering Pelago Direct's structured native collaboration tools (zero CLI parsing).
import type { Bot } from '../../shared/bot-types'
import { resolveEffectiveWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { botOfSession, botOfSessionOrPersona } from '../bots/bot-session-tabs'
import { addCompanyToolForEmployee } from '../bots/pelago-company-tools/pelago-company-tool-ask'
import { botTurnFor } from '../bots/bot-turn-for'
import { ownerActsInTurn } from '../bots/bot-turn-recorded'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { isChatAppConnected, sendCollabImFile } from '../im-bridge/im-bridge-collab-send-file'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PelagoDirectCollabServicesWithReply } from './pelago-direct-collab-executor'
import {
  delegateCollabA2a,
  listCollabA2aPeers,
  precheckCollabA2aDelegate
} from './pelago-direct-collab-a2a-ops'
import { decideCollabApproval } from './pelago-direct-collab-approval-tool'
import { createPelagoDirectExtraCollabServices } from './pelago-direct-collab-services-extra'
import {
  getCollabCompanyCheckup,
  getCollabCompanyOverview
} from './pelago-direct-collab-company-tool'
import { inspectCollabArtifacts } from './pelago-direct-collab-artifact-ops'
import {
  notifyCollabWorkspaceFileChanged,
  upsertCollabDashboardCard
} from './pelago-direct-collab-card-ops'
import {
  actOnCollabDelegation,
  dispatchCollabDelegation,
  escalateCollabDelegation,
  listCollabDelegations,
  reportCollabDelegation
} from './pelago-direct-collab-delegation-ops'
import {
  inspectCollabCodeBranch,
  listCollabWorkspaces,
  startCollabCodeTask
} from './pelago-direct-collab-dev-ops'
import { readCollabSharedMemory, writeCollabSharedMemory } from './pelago-direct-collab-memory-ops'
import {
  answerCollabWorkflowPlan,
  controlCollabPipelineRun,
  listCollabOwnTools
} from './pelago-direct-collab-pipeline-control'
import { createCollabPipeline } from './pelago-direct-collab-pipeline-create'
import {
  getCollabPipelineRunStatus,
  listCollabPipelines,
  runCollabPipeline
} from './pelago-direct-collab-pipeline-ops'
import {
  getCollabGovernanceMatrix,
  inspectCollabSubordinate,
  writeCollabSubordinate
} from './pelago-direct-collab-subordinate-ops'
import {
  registerPelagoDirectRuntimeRecipientPredicate,
  replyCollabTeammateMessage,
  sendCollabTeammateMessage
} from './pelago-direct-collab-teammate-ops'
import type { PelagoDirectCollabCaller } from './pelago-direct-collab-types'
import { createPelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance'
import { mayRunWorkflowTests, type WorkflowTestsQuestion } from './pelago-direct-workflow-tests'
import {
  isCollabAutomationRunSession,
  recordCollabAutomationRunResult
} from './pelago-direct-collab-automation-ops'
import {
  getCollabRunHistory,
  setCollabEmergencyStop
} from './pelago-direct-collab-runs-ops'
import { draftCollabEmail } from './pelago-direct-collab-email-ops'
import { executeOwnerPipelineSlashCommand } from './pelago-direct-pipeline-command'

async function requireVerifiedOwnerBot(
  runtime: OrcaRuntimeService,
  caller: PelagoDirectCollabCaller,
  options?: { allowPersonaDevTools?: boolean }
): Promise<Bot> {
  runtime.bots.assertEnabled()
  if (
    runtime.lookAround.botOfLook(caller.sessionId) !== null ||
    runtime.lookAround.botOfTidyUp(caller.sessionId) !== null
  ) {
    throw new Error('Collaboration tools are disabled in background look-around/tidy-up runs.')
  }
  const bot = runtime.bots.list().find((entry) => entry.id === caller.initialBotId) ?? null
  if (!bot) {
    throw new Error('Active company employee no longer exists.')
  }
  if (bot.paused) {
    throw new Error('Paused company employees cannot perform collaboration actions.')
  }
  const sessionBot = options?.allowPersonaDevTools
    ? botOfSessionOrPersona(runtime.bots, caller.sessionId)
    : botOfSession(runtime.bots, caller.sessionId)
  if (!sessionBot || sessionBot.id !== bot.id) {
    throw new Error('Collaboration tools can only run from the employee home session.')
  }
  const turnFor = await botTurnFor(runtime, caller.sessionId, {
    verifiedSessionId: caller.sessionId
  })
  if (turnFor !== 'owner') {
    throw new Error(
      'Collaboration actions require verified owner turn provenance (blocked for external triggers).'
    )
  }
  return bot
}

/** Creates the server-side native collaboration bridge bound to `runtime` (single RBAC/governance source of truth). */
export function createPelagoDirectCollabServices(
  runtime: OrcaRuntimeService
): PelagoDirectCollabServicesWithReply {
  registerPelagoDirectRuntimeRecipientPredicate(runtime)
  const executionGovernance = {
    ...createPelagoDirectExecutionGovernanceBridge(runtime),
    mayRunWorkflowTests: (question: WorkflowTestsQuestion) => mayRunWorkflowTests(runtime, question)
  }
  return {
    readGovernancePolicy: async () =>
      (await readZtcSharedDefaults().catch(() => null))?.governancePolicy ?? 'approval',
    readWebAccessPolicy: async (bot) =>
      resolveEffectiveWebAccessPolicy(await readZtcSharedDefaults().catch(() => null), bot),
    executionGovernance,
    notifyWorkspaceFileChanged: (input) => notifyCollabWorkspaceFileChanged(runtime, input),
    isOwnerActingTurn: (sessionId, turnId) => ownerActsInTurn(runtime, sessionId, turnId),
    isActiveIsolatedPipelineSession: (sessionId) =>
      runtime.pelagoPipelines?.isIsolatedWorktreeSession?.(sessionId) === true,
    hasActivePipelineSession: (sessionId) =>
      runtime.pelagoPipelines?.hasActivePipelinesForSession?.(sessionId) === true,
    isAutomationRunSession: (sessionId) => isCollabAutomationRunSession(runtime, sessionId),
    recordAutomationRunResult: (caller, input) =>
      recordCollabAutomationRunResult(runtime, caller, input),
    getRunHistory: (caller, input) => getCollabRunHistory(runtime, caller, input),
    setAutomationEmergencyStop: (caller, input) => setCollabEmergencyStop(runtime, caller, input),
    executeOwnerPipelineSlashCommand: (input) =>
      executeOwnerPipelineSlashCommand({ runtime, ...input }),

    dispatchDelegation: async (caller, input) =>
      dispatchCollabDelegation(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller),
        caller.sessionId,
        input
      ),
    reportDelegation: async (caller, input) =>
      reportCollabDelegation(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller),
        caller.sessionId,
        input
      ),
    escalateDelegation: async (caller, input) =>
      escalateCollabDelegation(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller),
        caller.sessionId,
        input
      ),
    actOnDelegation: async (caller, input) =>
      actOnCollabDelegation(runtime, await requireVerifiedOwnerBot(runtime, caller), input, caller.sessionId),
    decideApproval: async (caller, input) =>
      decideCollabApproval(runtime, await requireVerifiedOwnerBot(runtime, caller), input),
    ...createPelagoDirectExtraCollabServices(runtime, requireVerifiedOwnerBot),
    listDelegations: async (caller, input) =>
      listCollabDelegations(runtime, await requireVerifiedOwnerBot(runtime, caller), input),
    sendTeammateMessage: async (caller, input) =>
      sendCollabTeammateMessage(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller),
        caller,
        input
      ),
    replyTeammateMessage: async (caller, input) =>
      replyCollabTeammateMessage(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller),
        caller,
        input
      ),
    upsertDashboardCard: async (caller, input) =>
      upsertCollabDashboardCard(runtime, await requireVerifiedOwnerBot(runtime, caller), input),

    listPipelines: async (caller, { toolsOf, ...input }) => {
      const bot = await requireVerifiedOwnerBot(runtime, caller)
      return toolsOf
        ? listCollabOwnTools(runtime, bot, toolsOf)
        : listCollabPipelines(runtime, bot, input)
    },
    controlPipelineRun: async (caller, input) =>
      controlCollabPipelineRun(runtime, await requireVerifiedOwnerBot(runtime, caller), input),
    answerWorkflowPlan: async (caller, input) =>
      answerCollabWorkflowPlan(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller),
        caller.sessionId,
        input
      ),
    createPipeline: async (caller, input) =>
      createCollabPipeline(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller),
        caller.sessionId,
        input
      ),
    addCompanyTool: async (caller, { draft, ...how }) => {
      const bot = await requireVerifiedOwnerBot(runtime, caller)
      return { text: await addCompanyToolForEmployee(runtime, { bot, sessionId: caller.sessionId, ...how }, draft) }
    },
    getCompanyOverview: (caller) => getCollabCompanyOverview(runtime, caller),
    getCompanyCheckup: (caller, input) => getCollabCompanyCheckup(runtime, caller, input),
    runPipeline: async (caller, input) =>
      runCollabPipeline(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller),
        caller.sessionId,
        input
      ),
    getPipelineRunStatus: async (caller, input) =>
      getCollabPipelineRunStatus(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller),
        caller.sessionId,
        input
      ),
    readSharedMemory: async (caller, input) =>
      readCollabSharedMemory(runtime, await requireVerifiedOwnerBot(runtime, caller), input, caller.sessionId),
    writeSharedMemory: async (caller, input) =>
      writeCollabSharedMemory(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller),
        caller.sessionId,
        input
      ),
    hasChatApp: () => isChatAppConnected(runtime),
    sendImFile: async (caller, input) =>
      sendCollabImFile(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller),
        caller.sessionId,
        input
      ),
    draftEmail: async (caller, input) => {
      await requireVerifiedOwnerBot(runtime, caller)
      return draftCollabEmail(runtime, input)
    },
    listWorkspaces: async (caller, input) =>
      listCollabWorkspaces(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller, { allowPersonaDevTools: true }),
        caller.sessionId,
        input
      ),
    startCodeTask: async (caller, input) =>
      startCollabCodeTask(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller, { allowPersonaDevTools: true }),
        caller.sessionId,
        input
      ),
    inspectCodeBranch: async (caller, input) =>
      inspectCollabCodeBranch(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller, { allowPersonaDevTools: true }),
        caller.sessionId,
        input
      ),
    inspectArtifacts: async (caller, input) =>
      inspectCollabArtifacts(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller, { allowPersonaDevTools: true }),
        caller.sessionId,
        input
      ),
    precheckA2aDelegate: (input) => precheckCollabA2aDelegate({ runtime, ...input }),
    listA2aPeers: async (caller, input, signal) =>
      listCollabA2aPeers(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller, { allowPersonaDevTools: true }),
        { ...input, sessionId: caller.sessionId },
        signal
      ),
    delegateA2a: async (caller, input, signal) =>
      delegateCollabA2a(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller, { allowPersonaDevTools: true }),
        caller.sessionId,
        input,
        signal
      ),
    inspectSubordinate: async (caller, input) =>
      inspectCollabSubordinate(runtime, await requireVerifiedOwnerBot(runtime, caller), input),
    writeSubordinate: async (caller, input) =>
      writeCollabSubordinate(
        runtime,
        await requireVerifiedOwnerBot(runtime, caller),
        caller.sessionId,
        input
      ),
    getGovernanceMatrix: async (caller, input) =>
      getCollabGovernanceMatrix(runtime, await requireVerifiedOwnerBot(runtime, caller), input)
  }
}
