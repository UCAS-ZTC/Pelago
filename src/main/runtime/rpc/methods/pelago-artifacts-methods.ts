// RPC methods for Pelago Verified Artifacts & Source Grounding (`pelago.artifacts.*`).
import {
  PelagoArtifactExtractParams,
  PelagoArtifactGetParams,
  PelagoArtifactListParams,
  PelagoArtifactMemoryLinkParams,
  PelagoArtifactRemoveParams,
  PelagoArtifactVerifyParams
} from '../../../../shared/ztc-bots/pelago-verified-artifact-rpc-params'
import { resolveExtractBudgetGuard } from '../../../bots/pelago-model-routing/pelago-extract-budget-guard'
import {
  canBotReadArtifact,
  filterAuthorizedArtifactsForBot
} from '../../../bots/pelago-artifacts/pelago-artifact-access'
import { authorizePelagoGovernance } from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { getHostModelFabricService } from '../../../model-fabric/model-fabric-runtime-service'
import { collectActiveModelFabricVaultSecrets } from '../../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../../pelago-direct/pelago-direct-output-sanitizer'
import {
  extractGroundedWithModelFabric,
  verifyClaimsDeterministically
} from '../../../pelago-grounding/pelago-grounded-extractor'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertHostDesktopOwner, isPairedBrowserCaller } from './bots-caller-gates'
import {
  normalizeFactTextForProvenance,
  requireArtifactCaller,
  resolveArtifactCallerActsForOwner,
  resolveArtifactSourceForCaller
} from './pelago-artifacts-caller-auth'
import { PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD } from './pelago-artifacts-office-preview'

export const PELAGO_ARTIFACTS_METHODS = [
  defineMethod({
    name: 'pelago.artifacts.extract',
    permission: 'workspace',
    params: PelagoArtifactExtractParams,
    handler: async (params, context) => {
      const resolved = requireArtifactCaller(context, params, 'pelago.artifacts.extract')
      const { runtime } = context
      const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
      try {
        const svc = getHostModelFabricService()
        svc.setBotResolver((botId) => runtime.bots.list().find((b) => b.id === botId))
        const { allowedTiers, checkBudgetHardLocked } = await resolveExtractBudgetGuard(runtime, resolved.callerBot ?? null)
        const actsForOwner = await resolveArtifactCallerActsForOwner(context, resolved)
        const allowVisionOcr = actsForOwner && resolved.callerBot?.paused !== true
        const visionOcr = allowVisionOcr
          ? {
              modelFabricService: svc, allowedTiers, vaultSecrets, checkBudgetHardLocked,
              ...(resolved.callerBot?.id ? { botId: resolved.callerBot.id } : {}),
              ...(resolved.verifiedSessionId ? { sessionId: resolved.verifiedSessionId } : {})
            }
          : undefined
        const source = await resolveArtifactSourceForCaller({ context, params, resolved, visionOcr })

        const activeStep = resolved.verifiedSessionId
          ? await runtime.pelagoPipelines
              .findActiveStepBySession(resolved.verifiedSessionId)
              .catch(() => null)
          : null
        const producerKind = resolved.isAgentCaller
          ? activeStep
            ? 'pipeline_step'
            : 'bot_cli'
          : (params.producerKind ?? 'user_manual')

        const artifact = await extractGroundedWithModelFabric({
          title: params.title ?? source.label,
          description: params.description ?? null,
          producerKind,
          producerBotId: resolved.callerBot?.id ?? null,
          sessionId: resolved.verifiedSessionId ?? null,
          taskId: activeStep?.stepExecId ?? (resolved.isAgentCaller ? null : (params.taskId ?? null)),
          contextId: activeStep?.runId ?? (resolved.isAgentCaller ? null : (params.contextId ?? null)),
          worktreeId: source.worktreeId ?? (resolved.isAgentCaller ? null : (params.worktreeId ?? null)),
          groundingPolicy: params.groundingPolicy ?? 'annotate',
          vaultSecrets,
          source,
          instructions: params.instructions,
          classes: params.classes,
          passes: params.passes,
          modelSpec: params.modelSpec,
          allowedTiers,
          modelFabricService: svc,
          checkBudgetHardLocked
        })
        const saved = await runtime.pelagoArtifacts.save(artifact)
        return { artifact: saved }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        throw new InvalidArgumentError(scrubDirectToolText(msg, vaultSecrets))
      }
    }
  }),

  defineMethod({
    name: 'pelago.artifacts.verify',
    permission: 'workspace',
    params: PelagoArtifactVerifyParams,
    handler: async (params, context) => {
      const resolved = requireArtifactCaller(context, params, 'pelago.artifacts.verify')
      const { runtime } = context
      const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
      try {
        // Keep `pelago.artifacts.verify` strictly 0-Token deterministic (never trigger paid Vision OCR).
        const source = await resolveArtifactSourceForCaller({ context, params, resolved })
        const activeStep = resolved.verifiedSessionId
          ? await runtime.pelagoPipelines
              .findActiveStepBySession(resolved.verifiedSessionId)
              .catch(() => null)
          : null
        const producerKind = resolved.isAgentCaller
          ? activeStep
            ? 'pipeline_step'
            : 'bot_cli'
          : (params.producerKind ?? 'user_manual')
        const artifact = verifyClaimsDeterministically({
          title: params.title,
          description: params.description ?? null,
          producerKind,
          producerBotId: resolved.callerBot?.id ?? null,
          sessionId: resolved.verifiedSessionId ?? null,
          taskId: activeStep?.stepExecId ?? (resolved.isAgentCaller ? null : (params.taskId ?? null)),
          contextId: activeStep?.runId ?? (resolved.isAgentCaller ? null : (params.contextId ?? null)),
          worktreeId: source.worktreeId ?? (resolved.isAgentCaller ? null : (params.worktreeId ?? null)),
          groundingPolicy: params.groundingPolicy ?? 'annotate',
          vaultSecrets,
          source,
          claims: params.claims,
          summaryText: params.summaryText,
          structuredData: params.structuredData
        })
        const saved = await runtime.pelagoArtifacts.save(artifact)
        return { artifact: saved }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        throw new InvalidArgumentError(scrubDirectToolText(msg, vaultSecrets))
      }
    }
  }),

  defineMethod({
    name: 'pelago.artifacts.get',
    permission: 'workspace',
    params: PelagoArtifactGetParams,
    handler: async (params, context) => {
      const resolved = requireArtifactCaller(context, params, 'pelago.artifacts.get')
      if (!resolved.isAgentCaller && isPairedBrowserCaller(context)) {
        throw new InvalidArgumentError(
          'Browser-paired clients cannot export verified artifact snapshots.'
        )
      }
      const artifact = await context.runtime.pelagoArtifacts.get(
        params.artifactId,
        params.includeSnapshot !== false
      )
      if (!artifact) {
        return { artifact: null, freshness: [] }
      }
      if (resolved.isAgentCaller && resolved.callerBot) {
        const actsForOwner = await resolveArtifactCallerActsForOwner(context, resolved)
        const allowed = await canBotReadArtifact({
          runtime: context.runtime,
          callerBot: resolved.callerBot,
          verifiedSessionId: resolved.verifiedSessionId,
          actsForOwner,
          artifact
        })
        if (!allowed) {
          return { artifact: null, freshness: [] }
        }
      }
      const freshness = params.checkSourceFreshness
        ? await context.runtime.pelagoArtifacts.checkSourceFreshness(artifact)
        : []
      return { artifact, freshness }
    }
  }),

  defineMethod({
    name: 'pelago.artifacts.list',
    permission: 'workspace',
    params: PelagoArtifactListParams,
    handler: async (params, context) => {
      const resolved = requireArtifactCaller(context, params, 'pelago.artifacts.list')
      if (!resolved.isAgentCaller && isPairedBrowserCaller(context)) {
        throw new InvalidArgumentError(
          'Browser-paired clients cannot list cross-employee verified artifacts.'
        )
      }
      if (resolved.isAgentCaller && resolved.callerBot) {
        const actsForOwner = await resolveArtifactCallerActsForOwner(context, resolved)
        const requestedLimit = params.limit ?? 50
        const candidates = await context.runtime.pelagoArtifacts.list({
          botId: params.botId,
          taskId: params.taskId,
          contextId: params.contextId,
          worktreeId: params.worktreeId,
          producerKind: params.producerKind,
          verdict: params.verdict,
          limit: Math.min(200, Math.max(requestedLimit * 3, 60))
        })
        const authorized = await filterAuthorizedArtifactsForBot({
          runtime: context.runtime,
          callerBot: resolved.callerBot,
          verifiedSessionId: resolved.verifiedSessionId,
          actsForOwner,
          artifacts: candidates
        })
        return { artifacts: authorized.slice(0, requestedLimit) }
      }
      return {
        artifacts: await context.runtime.pelagoArtifacts.list({
          botId: params.botId,
          taskId: params.taskId,
          contextId: params.contextId,
          worktreeId: params.worktreeId,
          producerKind: params.producerKind,
          verdict: params.verdict,
          limit: params.limit
        })
      }
    }
  }),

  defineMethod({
    name: 'pelago.artifacts.remove',
    permission: 'workspace',
    params: PelagoArtifactRemoveParams,
    handler: async (params, context) => {
      const resolved = requireArtifactCaller(context, params, 'pelago.artifacts.remove')
      if (!resolved.isAgentCaller && !resolved.isHumanCli) {
        assertHostDesktopOwner(
          context,
          'Only the desktop owner or producing bot can remove verified artifacts.'
        )
      }
      const existing = await context.runtime.pelagoArtifacts.get(params.artifactId, false)
      if (!existing) {
        return { removed: false }
      }
      if (resolved.isAgentCaller && existing.producerBotId !== resolved.callerBot?.id) {
        throw new InvalidArgumentError('Bots can only remove artifacts they produced.')
      }
      return { removed: await context.runtime.pelagoArtifacts.remove(params.artifactId) }
    }
  }),

  defineMethod({
    name: 'pelago.artifacts.linkMemory',
    permission: 'workspace',
    params: PelagoArtifactMemoryLinkParams,
    handler: async (params, context) => {
      const resolved = requireArtifactCaller(context, params, 'pelago.artifacts.linkMemory')
      if (!resolved.isAgentCaller && !resolved.isHumanCli) {
        if (params.scopeKey === 'shared' || isPairedBrowserCaller(context)) {
          assertHostDesktopOwner(
            context,
            'Linking artifact provenance to shared memory requires desktop owner access.'
          )
        }
      }
      let pendingGate: Awaited<ReturnType<typeof authorizePelagoGovernance>> | null = null
      if (resolved.isAgentCaller) {
        const ownScope = `bot:${resolved.callerBot?.id ?? ''}`
        if (params.scopeKey !== 'shared' && params.scopeKey !== ownScope) {
          throw new InvalidArgumentError(
            'Bots may only link provenance to shared or their own memory scope.'
          )
        }
        if (params.scopeKey === 'shared') {
          pendingGate = await authorizePelagoGovernance(context, params, {
            action: 'shared_memory.edit'
          })
        }
      }
      const existing = await context.runtime.pelagoArtifacts.get(params.artifactId, false)
      if (!existing) {
        throw new InvalidArgumentError(`Verified artifact not found: ${params.artifactId}`)
      }
      if (resolved.isAgentCaller && existing.producerBotId !== resolved.callerBot?.id) {
        throw new InvalidArgumentError('Bots can only link provenance to artifacts they produced.')
      }
      if (params.spanIds && params.spanIds.length > 0) {
        const validIds = new Set(existing.spans.map((s) => s.spanId))
        const unknown = params.spanIds.filter((id) => !validIds.has(id))
        if (unknown.length > 0) {
          throw new InvalidArgumentError(
            `Unknown spanId(s) for artifact ${params.artifactId}: ${unknown.join(', ')}`
          )
        }
      }
      const canonicalFact = normalizeFactTextForProvenance(params.factText)
      if (pendingGate && pendingGate.verdict === 'propose') {
        const proposal = await context.runtime.pelagoOrg.createProposal({
          actorBotId: pendingGate.actorBot.id,
          actorBotName: pendingGate.actorBot.name,
          authorizedByBotId: pendingGate.authorizedByBotId,
          delegationId: pendingGate.delegationId,
          action: 'shared_memory.edit',
          targetId: '_shared/MEMORY.md',
          summary: `Link provenance ${params.artifactId} to shared memory fact`,
          reason: params.reason ?? null,
          payloadJson: JSON.stringify({
            op: 'link_provenance',
            artifactId: params.artifactId,
            factText: canonicalFact,
            ...(params.spanIds ? { spanIds: params.spanIds } : {})
          })
        })
        return { provenance: null, pendingApproval: true, proposal }
      }
      const linked = await context.runtime.pelagoArtifacts.linkMemoryProvenance({
        scopeKey: params.scopeKey,
        factText: canonicalFact,
        artifactId: params.artifactId,
        spanIds: params.spanIds
      })
      if (!linked) {
        throw new InvalidArgumentError(`Verified artifact not found: ${params.artifactId}`)
      }
      return { provenance: linked }
    }
  }),

  PELAGO_ARTIFACTS_OFFICE_PREVIEW_METHOD
] as const
