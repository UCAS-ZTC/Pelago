// Runtime service bridge powering Pelago Direct's structured native collaboration tools (zero CLI parsing).
import { join, resolve } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { botsRootFolder } from '../bots/bot-home'
import { runtimeBotGroups } from '../bots/bot-group-runtime'
import { effectiveBotAuthority } from '../../shared/ztc-bots/pelago-org-authority'
import { isPelagoDigestCardId } from '../../shared/ztc-bots/pelago-operating-digest'
import { isOrgAncestor, normalizeBotOrg } from '../../shared/ztc-bots/pelago-org-tree'
import { resolveEffectiveWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  ZtcCardUpsertParams,
  type ZtcCardBlock
} from '../../shared/ztc-cards/ztc-card-schema'
import { botOfSession, botOfSessionOrPersona } from '../bots/bot-session-tabs'
import { botTurnFor } from '../bots/bot-turn-for'
import { parseDelegationDeliverables } from '../bots/pelago-org/pelago-delegation-deliverables'
import { enrichDelegationReportResult } from '../bots/pelago-org/pelago-delegation-report-enrichment'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { sendCollabImFile } from '../im-bridge/im-bridge-collab-send-file'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  delegateCollabA2a,
  listCollabA2aPeers,
  precheckCollabA2aDelegate
} from './pelago-direct-collab-a2a-ops'
import { inspectCollabArtifacts } from './pelago-direct-collab-artifact-ops'
import {
  inspectCollabCodeBranch,
  listCollabWorkspaces,
  startCollabCodeTask
} from './pelago-direct-collab-dev-ops'
import { readCollabSharedMemory, writeCollabSharedMemory } from './pelago-direct-collab-memory-ops'
import {
  getCollabPipelineRunStatus,
  listCollabPipelines,
  runCollabPipeline
} from './pelago-direct-collab-pipeline-ops'
import type {
  PelagoDirectCollabCaller,
  PelagoDirectCollabServices
} from './pelago-direct-collab-types'
import { createPelagoDirectExecutionGovernanceBridge } from './pelago-direct-exec-governance'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { executeOwnerPipelineSlashCommand } from './pelago-direct-pipeline-command'

const RESERVED_DIRECTIVE_CARD_PREFIX = /^directive-/i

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
): PelagoDirectCollabServices {
  const executionGovernance = createPelagoDirectExecutionGovernanceBridge(runtime)
  return {
    readGovernancePolicy: async () =>
      (await readZtcSharedDefaults().catch(() => null))?.governancePolicy ?? 'approval',
    readWebAccessPolicy: async (bot) =>
      resolveEffectiveWebAccessPolicy(await readZtcSharedDefaults().catch(() => null), bot),
    executionGovernance,
    notifyWorkspaceFileChanged: ({ sessionId, path, cwd }) => {
      try {
        if (!runtime.bots.enabled()) {
          return
        }
        const normalizedPath = path.trim()
        const absTarget = normalizedPath
          ? cwd?.trim()
            ? resolve(cwd.trim(), normalizedPath)
            : resolve(normalizedPath)
          : ''
        const deptsRoot = resolve(join(botsRootFolder(), '_departments'))
        const touchesDept = Boolean(absTarget && isDescendantOrEqual(absTarget, deptsRoot))
        const isGroupSess = isBotGroupMemberSession(sessionId)
        const groupIds = new Set<string>()
        if (isGroupSess || absTarget) {
          const allGroups = runtimeBotGroups(runtime).store.list()
          const folderById = absTarget
            ? new Map(runtime.listFolderWorkspaces().map((fw) => [fw.id, fw.folderPath]))
            : null
          for (const group of allGroups) {
            if (isGroupSess) {
              const inRoot = group.members.some((m) => m.sessionId === sessionId)
              const inThread = (group.threads ?? []).some((th) =>
                th.members.some((m) => m.sessionId === sessionId)
              )
              if (inRoot || inThread) {
                groupIds.add(group.id)
              }
            }
            if (absTarget && folderById) {
              const folderPath = folderById.get(group.folderWorkspaceId)
              if (folderPath && isDescendantOrEqual(absTarget, resolve(folderPath))) {
                groupIds.add(group.id)
              }
            }
          }
        }
        if (groupIds.size > 0) {
          runtime.notifyBotsChanged({ kinds: ['groups'], groupIds: [...groupIds] })
        }
        if (touchesDept) {
          runtime.notifyBotsChanged({ kinds: ['org'] })
        }
      } catch {
        // Best-effort UI refresh notification; never block tool completion.
      }
    },
    isOwnerActingTurn: async (sessionId) =>
      (await botTurnFor(runtime, sessionId, { verifiedSessionId: sessionId }).catch(() => 'none')) ===
      'owner',
    isActiveIsolatedPipelineSession: (sessionId) =>
      runtime.pelagoPipelines?.isIsolatedWorktreeSession?.(sessionId) === true,
    hasActivePipelineSession: (sessionId) =>
      runtime.pelagoPipelines?.hasActivePipelinesForSession?.(sessionId) === true,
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
      return { ok: true, delegationId: delegation.delegationId, status: delegation.status, settledAt: delegation.settledAt }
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
      return { ok: true, delegationId: delegation.delegationId, status: delegation.status, revisionCount: delegation.revisionCount }
    },

    listDelegations: async (caller, input) => {
      const callerBot = await requireVerifiedOwnerBot(runtime, caller)
      const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
      const scrub = (s: string) => scrubDirectToolText(s, vaultSecrets)
      const limit = Math.max(1, Math.min(50, input.limit ?? 20))
      const [all, departments] = await Promise.all([
        runtime.pelagoOrg.listDelegations({ batchId: input.batchId, activeOnly: input.activeOnly, limit: Math.max(limit, 200) }),
        runtime.pelagoOrg.listDepartments().catch(() => [])
      ])
      const bots = runtime.bots.list()
      const scoped = all
        .filter((d) => d.assigneeBotId === callerBot.id || d.issuerBotId === callerBot.id || isOrgAncestor(bots, callerBot.id, d.assigneeBotId, departments))
        .slice(0, limit)
      return {
        count: scoped.length,
        delegations: scoped.map((d) => {
          const deliv = parseDelegationDeliverables(d.resultJson)
          const safeCodes = deliv.codeDeliveries.map((cd) => ({
            ...cd,
            branch: scrub(cd.branch),
            ...(cd.repoName ? { repoName: scrub(cd.repoName) } : {}),
            ...(cd.baseRef ? { baseRef: scrub(cd.baseRef) } : {})
          }))
          return {
            delegationId: d.delegationId,
            parentDelegationId: d.parentDelegationId,
            title: scrub(d.title),
            status: d.status,
            assigneeBotId: d.assigneeBotId,
            issuerBotId: d.issuerBotId,
            batchId: d.batchId,
            summary: d.summary ? scrub(d.summary.slice(0, 240)) : null,
            ...(safeCodes[0] ? { codeDelivery: safeCodes[0] } : {}),
            ...(safeCodes.length > 1 ? { codeDeliveries: safeCodes } : {}),
            ...(deliv.artifactIds.length > 0 ? { artifactIds: deliv.artifactIds } : {}),
            ...(deliv.deliverablePaths.length > 0 ? { deliverablePaths: deliv.deliverablePaths.map(scrub) } : {})
          }
        })
      }
    },

    upsertDashboardCard: async (caller, input) => {
      const callerBot = await requireVerifiedOwnerBot(runtime, caller)
      const trimmedCardId = input.cardId.trim()
      if (RESERVED_DIRECTIVE_CARD_PREFIX.test(trimmedCardId) || isPelagoDigestCardId(trimmedCardId) !== null) {
        throw new Error(`Card ID "${trimmedCardId}" is reserved for server-managed briefings or operating digests.`)
      }
      const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
      const scrub = (s: string) => scrubDirectToolText(s, vaultSecrets)
      const isShared = input.shared === true
      if (isShared) {
        const defaults = await readZtcSharedDefaults().catch(() => null)
        const auth = effectiveBotAuthority(callerBot, defaults?.governancePolicy ?? 'approval')
        if (!auth.manageSharedHub || auth.requiresOwnerApprovalForGlobalConfig) {
          throw new Error('Publishing shared company briefing cards requires Shared Hub authority (restricted under Mode C).')
        }
      }
      const ownerBotId = isShared ? ZTC_CARD_SHARED_OWNER_ID : callerBot.id
      const existing = await runtime.botCards.get(ownerBotId, trimmedCardId).catch(() => null)
      if (
        isShared &&
        existing &&
        normalizeBotOrg(callerBot).role !== 'chief' &&
        (existing.updatedByBotId === null || existing.updatedByBotId !== callerBot.id)
      ) {
        throw new Error('Cannot overwrite an owner-created or another employee’s shared dashboard card.')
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
        cardId: trimmedCardId,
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

    listPipelines: async (caller, input) => listCollabPipelines(runtime, await requireVerifiedOwnerBot(runtime, caller), input),
    runPipeline: async (caller, input) => runCollabPipeline(runtime, await requireVerifiedOwnerBot(runtime, caller), caller.sessionId, input),
    getPipelineRunStatus: async (caller, input) => getCollabPipelineRunStatus(runtime, await requireVerifiedOwnerBot(runtime, caller), caller.sessionId, input),
    readSharedMemory: async (caller, input) => readCollabSharedMemory(runtime, await requireVerifiedOwnerBot(runtime, caller), input),
    writeSharedMemory: async (caller, input) => writeCollabSharedMemory(runtime, await requireVerifiedOwnerBot(runtime, caller), caller.sessionId, input),
    sendImFile: async (caller, input) => sendCollabImFile(runtime, await requireVerifiedOwnerBot(runtime, caller), caller.sessionId, input),
    listWorkspaces: async (caller, input) =>
      listCollabWorkspaces(runtime, await requireVerifiedOwnerBot(runtime, caller, { allowPersonaDevTools: true }), caller.sessionId, input),
    startCodeTask: async (caller, input) =>
      startCollabCodeTask(runtime, await requireVerifiedOwnerBot(runtime, caller, { allowPersonaDevTools: true }), caller.sessionId, input),
    inspectCodeBranch: async (caller, input) =>
      inspectCollabCodeBranch(runtime, await requireVerifiedOwnerBot(runtime, caller, { allowPersonaDevTools: true }), caller.sessionId, input),
    inspectArtifacts: async (caller, input) =>
      inspectCollabArtifacts(runtime, await requireVerifiedOwnerBot(runtime, caller, { allowPersonaDevTools: true }), caller.sessionId, input),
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
      )
  }
}
