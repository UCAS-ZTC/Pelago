// Runtime service bridge powering Pelago Direct's structured native collaboration tools (zero CLI parsing).
import type { Bot } from '../../shared/bot-types'
import { effectiveBotAuthority } from '../../shared/ztc-bots/pelago-org-authority'
import { isOrgAncestor, normalizeBotOrg } from '../../shared/ztc-bots/pelago-org-tree'
import { resolveEffectiveWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  ZtcCardUpsertParams,
  type ZtcCardBlock
} from '../../shared/ztc-cards/ztc-card-schema'
import { botOfSession } from '../bots/bot-session-tabs'
import { botTurnFor } from '../bots/bot-turn-for'
import { enrichDelegationReportResult } from '../bots/pelago-org/pelago-delegation-report-enrichment'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { readCollabSharedMemory, writeCollabSharedMemory } from './pelago-direct-collab-memory-ops'
import {
  getCollabPipelineRunStatus,
  listCollabPipelines,
  runCollabPipeline
} from './pelago-direct-collab-pipeline-ops'
import { executeOwnerPipelineSlashCommand } from './pelago-direct-pipeline-command'
import { createPelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance'
import { sendCollabImFile } from '../im-bridge/im-bridge-collab-send-file'
import type {
  PelagoDirectCollabCaller,
  PelagoDirectCollabServices
} from './pelago-direct-collab-types'

const RESERVED_DIRECTIVE_CARD_PREFIX = /^directive-/i

async function requireVerifiedOwnerBot(
  runtime: OrcaRuntimeService,
  caller: PelagoDirectCollabCaller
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
  const sessionBot = botOfSession(runtime.bots, caller.sessionId)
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
): PelagoDirectCollabServices {
  const executionGovernance = createPelagoDirectExecutionGovernanceBridge(runtime)
  return {
    readGovernancePolicy: async () => {
      const defaults = await readZtcSharedDefaults().catch(() => null)
      return defaults?.governancePolicy ?? 'approval'
    },
    readWebAccessPolicy: async (bot) => {
      const defaults = await readZtcSharedDefaults().catch(() => null)
      return resolveEffectiveWebAccessPolicy(defaults, bot)
    },
    executionGovernance,

    isOwnerActingTurn: async (sessionId) => {
      try {
        const turnFor = await botTurnFor(runtime, sessionId, { verifiedSessionId: sessionId })
        return turnFor === 'owner'
      } catch {
        return false
      }
    },

    isActiveIsolatedPipelineSession: (sessionId) => runtime.pelagoPipelines?.isIsolatedWorktreeSession?.(sessionId) === true,
    hasActivePipelineSession: (sessionId) => runtime.pelagoPipelines?.hasActivePipelinesForSession?.(sessionId) === true,
    executeOwnerPipelineSlashCommand: (input) => executeOwnerPipelineSlashCommand({ runtime, ...input }),

    dispatchDelegation: async (caller, input) => {
      const callerBot = await requireVerifiedOwnerBot(runtime, caller)
      const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
      const scrub = (s: string) => scrubDirectToolText(s, vaultSecrets)
      runtime.pelagoOrg.armStallWatchdog()
      const delegation = await runtime.pelagoOrg.supervisor.dispatch({
        issuerBot: callerBot,
        issuerSessionId: caller.sessionId,
        toBot: input.toBot,
        title: scrub(input.title),
        body: scrub(input.body),
        acceptanceCriteria: input.acceptanceCriteria ? scrub(input.acceptanceCriteria) : undefined,
        batchId: input.batchId,
        expectedCount: input.expectedCount,
        parentDelegationId: input.parentDelegationId,
        notifyPolicy: input.notifyPolicy,
        timeoutMinutes: input.timeoutMinutes,
        tier: input.tier,
        specialty: input.specialty,
        taskKind: input.taskKind
      })
      return {
        ok: true,
        delegationId: delegation.delegationId,
        assigneeBotId: delegation.assigneeBotId,
        status: delegation.status,
        batchId: delegation.batchId,
        ...(delegation.routing ? { routing: delegation.routing } : {})
      }
    },

    reportDelegation: async (caller, input) => {
      const callerBot = await requireVerifiedOwnerBot(runtime, caller)
      const enrichedResult = await enrichDelegationReportResult({
        runtime,
        callerBot,
        verifiedSessionId: caller.sessionId,
        delegationId: input.delegationId,
        deliverablePaths: input.deliverablePaths,
        artifactIds: input.artifactIds
      })
      const delegation = await runtime.pelagoOrg.supervisor.report({
        callerBot,
        callerSessionId: caller.sessionId,
        delegationId: input.delegationId,
        summary: input.summary,
        result: enrichedResult
      })
      return {
        ok: true,
        delegationId: delegation.delegationId,
        status: delegation.status,
        settledAt: delegation.settledAt
      }
    },

    escalateDelegation: async (caller, input) => {
      const callerBot = await requireVerifiedOwnerBot(runtime, caller)
      const outcome = await runtime.pelagoOrg.supervisor.escalate({
        callerBot,
        callerSessionId: caller.sessionId,
        delegationId: input.delegationId,
        reason: input.reason,
        severity: input.severity
      })
      return {
        ok: true,
        delegationId: outcome.delegation?.delegationId ?? null,
        escalatedTo: outcome.targetBot?.name ?? 'owner',
        status: outcome.delegation?.status ?? 'escalated'
      }
    },

    actOnDelegation: async (caller, input) => {
      const callerBot = await requireVerifiedOwnerBot(runtime, caller)
      const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
      const delegation = await runtime.pelagoOrg.supervisor.actOnDelegation({
        callerBot,
        delegationId: input.delegationId,
        action: input.action,
        feedback: input.feedback ? scrubDirectToolText(input.feedback, vaultSecrets) : undefined
      })
      if (input.action === 'reject' && delegation.status === 'in_progress') {
        runtime.pelagoOrg.armStallWatchdog()
      }
      return {
        ok: true,
        delegationId: delegation.delegationId,
        status: delegation.status,
        revisionCount: delegation.revisionCount
      }
    },

    listDelegations: async (caller, input) => {
      const callerBot = await requireVerifiedOwnerBot(runtime, caller)
      const limit = Math.max(1, Math.min(50, input.limit ?? 20))
      const all = await runtime.pelagoOrg.listDelegations({
        batchId: input.batchId,
        activeOnly: input.activeOnly,
        limit: Math.max(limit, 200)
      })
      const bots = runtime.bots.list()
      const departments = await runtime.pelagoOrg.listDepartments().catch(() => [])
      const scoped = all
        .filter(
          (del) =>
            del.assigneeBotId === callerBot.id ||
            del.issuerBotId === callerBot.id ||
            isOrgAncestor(bots, callerBot.id, del.assigneeBotId, departments)
        )
        .slice(0, limit)
      return {
        count: scoped.length,
        delegations: scoped.map((d) => ({
          delegationId: d.delegationId,
          title: d.title,
          status: d.status,
          assigneeBotId: d.assigneeBotId,
          issuerBotId: d.issuerBotId,
          batchId: d.batchId,
          summary: d.summary?.slice(0, 240) ?? null
        }))
      }
    },

    upsertDashboardCard: async (caller, input) => {
      const callerBot = await requireVerifiedOwnerBot(runtime, caller)
      if (RESERVED_DIRECTIVE_CARD_PREFIX.test(input.cardId.trim())) {
        throw new Error('Card IDs starting with "directive-" are reserved for server-managed directive briefings.')
      }
      const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
      const scrub = (s: string) => scrubDirectToolText(s, vaultSecrets)
      const isShared = input.shared === true
      if (isShared) {
        const defaults = await readZtcSharedDefaults().catch(() => null)
        const auth = effectiveBotAuthority(callerBot, defaults?.governancePolicy ?? 'approval')
        if (!auth.manageSharedHub || auth.requiresOwnerApprovalForGlobalConfig) {
          throw new Error(
            'Publishing shared company briefing cards requires Shared Hub authority (restricted under Mode C); omit shared=true to publish under your own employee scope.'
          )
        }
      }
      const ownerBotId = isShared ? ZTC_CARD_SHARED_OWNER_ID : callerBot.id
      const existing = await runtime.botCards.get(ownerBotId, input.cardId.trim()).catch(() => null)
      if (
        isShared &&
        existing &&
        existing.updatedByBotId !== null &&
        existing.updatedByBotId !== callerBot.id &&
        normalizeBotOrg(callerBot).role !== 'chief'
      ) {
        throw new Error('Cannot overwrite another employee’s shared dashboard card.')
      }
      const safeTitle = scrub(input.title)
      const safeSubtitle = input.subtitle ? scrub(input.subtitle) : undefined
      const safeMarkdown = input.markdown?.trim() ? scrub(input.markdown.trim()) : undefined
      const blocks: ZtcCardBlock[] = []
      if (input.metrics && input.metrics.length > 0) {
        blocks.push({
          type: 'metrics',
          items: input.metrics.slice(0, 12).map((m) => ({
            label: scrub(m.label),
            value: scrub(m.value),
            ...(m.delta ? { delta: scrub(m.delta) } : {}),
            ...(m.trend ? { trend: m.trend } : {})
          }))
        })
      }
      if (safeMarkdown) {
        blocks.push({ type: 'markdown', content: safeMarkdown })
      }
      if (blocks.length === 0) {
        blocks.push({ type: 'markdown', content: safeSubtitle || safeTitle })
      }
      const validated = ZtcCardUpsertParams.parse({
        cardId: input.cardId,
        title: safeTitle,
        ...(safeSubtitle ? { subtitle: safeSubtitle } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(input.span ? { span: input.span } : {}),
        ...(input.tags ? { tags: input.tags.slice(0, 6).map(scrub) } : {}),
        shared: isShared,
        blocks
      })
      const card = await runtime.botCards.upsert({
        cardId: validated.cardId,
        ownerBotId,
        title: validated.title,
        subtitle: validated.subtitle,
        status: validated.status,
        span: validated.span,
        tags: validated.tags,
        blocks: validated.blocks,
        actions: [],
        evidence: null,
        updatedByBotId: callerBot.id
      })
      return { ok: true, cardId: card.cardId, ownerBotId: card.ownerBotId, version: card.version, status: card.status }
    },

    listPipelines: async (caller, input) =>
      listCollabPipelines(runtime, await requireVerifiedOwnerBot(runtime, caller), input),
    runPipeline: async (caller, input) =>
      runCollabPipeline(runtime, await requireVerifiedOwnerBot(runtime, caller), caller.sessionId, input),
    getPipelineRunStatus: async (caller, input) =>
      getCollabPipelineRunStatus(runtime, await requireVerifiedOwnerBot(runtime, caller), caller.sessionId, input),
    readSharedMemory: async (caller, input) =>
      readCollabSharedMemory(runtime, await requireVerifiedOwnerBot(runtime, caller), input),
    writeSharedMemory: async (caller, input) =>
      writeCollabSharedMemory(runtime, await requireVerifiedOwnerBot(runtime, caller), caller.sessionId, input),
    sendImFile: async (caller, input) =>
      sendCollabImFile(runtime, await requireVerifiedOwnerBot(runtime, caller), caller.sessionId, input)
  }
}
