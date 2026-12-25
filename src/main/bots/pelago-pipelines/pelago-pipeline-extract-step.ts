// Native grounded extraction step path producing host-stamped VerifiedArtifacts inside SOP Pipelines.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import {
  clampTier,
  type EffectivePelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type {
  PelagoModelPolicy,
  PelagoRoutableTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerifiedArtifact } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  renderSafeJsonTemplate,
  renderSafePromptFromContext
} from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { getHostModelFabricService } from '../../model-fabric/model-fabric-runtime-service'
import { extractGroundedWithModelFabric } from '../../pelago-grounding/pelago-grounded-extractor'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { resolveArtifactSourceInput } from '../pelago-artifacts/pelago-artifact-source-reader'
import { evaluateLayeredBotBudgetStatus } from '../pelago-model-routing/pelago-layered-budget'
import { computeUsageEventCost } from '../pelago-model-routing/pelago-model-budget'
import { isPureOwnerEvalReplayRun, storeDryRunArtifact } from './pelago-pipeline-dryrun-artifacts'
import { isUntrustedEventPipelineRun } from './pelago-pipeline-signals'
import type { StepDriverOutcome } from './pelago-pipeline-step-driver'
import type { PelagoPipelineWorkspaceContext } from './pelago-pipeline-workspace-binding'

export async function tryExecuteGroundedExtractStep(args: {
  runtime: OrcaRuntimeService
  run: PelagoPipelineRun
  node: PelagoPipelineAgentStepNode
  bot: Bot
  stepExecId: string
  evalRoot: Record<string, unknown>
  prompt: string
  policy: EffectivePelagoModelPolicy
  companyPolicy?: PelagoModelPolicy | null
  departments?: readonly PelagoDepartmentRecord[]
  departmentsUnavailable?: boolean
  effectiveTier?: PelagoRoutableTier
  effectiveModelSpec?: string
  vaultSecrets: readonly string[]
  workspace?: PelagoPipelineWorkspaceContext | null
  signal: AbortSignal
}): Promise<StepDriverOutcome | null> {
  const { runtime, run, node, bot, stepExecId, evalRoot, policy } = args
  if (node.outputMode !== 'verified_artifact' || !node.extractConfig) {
    return null
  }
  const cfg = node.extractConfig
  const filePath = cfg.filePathTemplate
    ? renderSafeJsonTemplate(cfg.filePathTemplate, evalRoot).trim() || undefined
    : undefined
  if (filePath && (!run.actsForOwner || isUntrustedEventPipelineRun(run))) {
    throw new Error(
      `External or untrusted pipeline runs cannot extract local files for step "${node.title}". Use inline textTemplate instead.`
    )
  }
  const rawText = cfg.textTemplate
    ? renderSafeJsonTemplate(cfg.textTemplate, evalRoot).trim() || undefined
    : undefined
  // Prefer filePath when both templates are configured and populated so dual-input blueprints never trap runs.
  const text = filePath ? undefined : rawText
  if (!filePath && !text) {
    throw new Error(
      `Grounded extraction step "${node.title}" resolved neither source filePath nor source text.`
    )
  }
  const rawFilePathTemplate = cfg.filePathTemplate?.trim() ?? ''
  const isPureOwnerEvalReplay =
    run.triggerKind === 'eval_replay' && isPureOwnerEvalReplayRun(run.runId)
  const isOwnerDirectInputTemplate =
    (run.triggerKind === 'owner' || isPureOwnerEvalReplay) &&
    run.provenance === 'owner' &&
    run.actsForOwner &&
    run.initiatedByBotId === null &&
    run.parentRunId === null &&
    /^\{\{[ \t]{0,8}input\.[A-Za-z0-9_-]{1,64}[ \t]{0,8}\}\}$/.test(rawFilePathTemplate)
  const hasAgentTemplatedFilePath =
    rawFilePathTemplate.includes('{{') && !isOwnerDirectInputTemplate
  const source = await resolveArtifactSourceInput({
    runtime,
    filePath,
    text,
    sourceLabel: filePath ?? node.title,
    worktreeId: args.workspace?.effectiveWorktreeId ?? run.worktreeId ?? undefined,
    workspaceRootOverride: args.workspace?.isFolderSnapshot ? args.workspace.path : undefined,
    isAgentCaller:
      !run.actsForOwner ||
      run.provenance !== 'owner' ||
      run.initiatedByBotId !== null ||
      (run.triggerKind === 'eval_replay' && !isPureOwnerEvalReplay) ||
      hasAgentTemplatedFilePath,
    actsForOwner: run.actsForOwner && !isUntrustedEventPipelineRun(run),
    callerBotId: bot.id,
    callerBotFolder: bot.folder
  })
  const svc = getHostModelFabricService()
  svc.setBotResolver((id) => runtime.bots.list().find((b) => b.id === id))
  const policyCeiling =
    run.actsForOwner && !isUntrustedEventPipelineRun(run)
      ? policy.maxTier
      : clampTier(policy.externalMaxTier, policy.maxTier)
  const requestedTier = args.effectiveTier ? clampTier(args.effectiveTier, policyCeiling) : undefined
  const clampedTier = requestedTier ?? policyCeiling
  const allowedTiers: PelagoRoutableTier[] = requestedTier
    ? requestedTier === 'economy'
      ? ['economy']
      : requestedTier === 'balanced'
        ? ['balanced', 'economy']
        : ['frontier', 'balanced', 'economy']
    : policyCeiling === 'economy'
      ? ['economy']
      : policyCeiling === 'balanced'
        ? ['economy', 'balanced']
        : ['economy', 'balanced', 'frontier']
  const instructions = cfg.instructions
    ? renderSafePromptFromContext(cfg.instructions, evalRoot)
    : args.prompt
  const artifact: PelagoVerifiedArtifact = await extractGroundedWithModelFabric({
    title: node.title,
    description: `Pipeline "${run.pipelineName}" · ${node.title}`,
    producerKind: 'pipeline_step',
    producerBotId: bot.id,
    sessionId: null,
    taskId: stepExecId,
    contextId: run.runId,
    worktreeId: run.worktreeId,
    groundingPolicy: cfg.groundingPolicy ?? 'annotate',
    vaultSecrets: args.vaultSecrets,
    source,
    instructions,
    classes: cfg.classes,
    passes: cfg.passes,
    modelSpec: args.effectiveModelSpec,
    ...(requestedTier ? { preferredTier: requestedTier } : {}),
    allowedTiers,
    modelFabricService: svc,
    dryRun: run.dryRunSinks,
    signal: args.signal,
    checkBudgetHardLocked: async () => {
      const check = await evaluateLayeredBotBudgetStatus({
        bot,
        companyPolicy: args.companyPolicy,
        departments: args.departments,
        departmentsUnavailable: args.departmentsUnavailable,
        allBots: runtime.bots.list(),
        effectiveBudget: policy.budget
      })
      return check.hardLocked
        ? `Bot "${bot.name}" hit configured model budget hard cap (${check.reasons.join('; ') || 'hard cap'}).`
        : null
    }
  })
  let saved: PelagoVerifiedArtifact
  if (run.dryRunSinks) {
    storeDryRunArtifact(run.runId, artifact)
    saved = artifact
  } else {
    saved = await runtime.pelagoArtifacts.save(artifact)
  }
  const dataPart = saved.parts.find((p) => p.kind === 'data')
  const summaryPart = saved.parts.find((p) => p.kind === 'text')
  const rawExtractions =
    dataPart?.kind === 'data' && Array.isArray(dataPart.data.extractions)
      ? (dataPart.data.extractions as Record<string, unknown>[])
      : []
  const fallbackExtractionsSummary =
    rawExtractions.length > 0
      ? rawExtractions
          .slice(0, 40)
          .map((e) => `- [${String(e.extractionClass ?? 'fact')}] ${String(e.extractionText ?? '')}`)
          .join('\n')
          .slice(0, 8_000)
      : ''
  const summaryText =
    summaryPart?.kind === 'text' && summaryPart.text.trim()
      ? summaryPart.text
      : fallbackExtractionsSummary || saved.title
  const rawSavedTier = saved.modelUsed?.tier
  const costTier: PelagoRoutableTier =
    rawSavedTier === 'economy' || rawSavedTier === 'balanced' || rawSavedTier === 'frontier'
      ? rawSavedTier
      : clampedTier
  const hasMeasuredUsage =
    typeof saved.modelUsed?.inputTokens === 'number' ||
    typeof saved.modelUsed?.outputTokens === 'number'
  const fallbackInputTokens = Math.ceil((source.text.length + instructions.length) / 4)
  const fallbackOutputTokens = Math.ceil(
    (summaryText.length + JSON.stringify(dataPart ?? {}).length) / 4
  )
  const inputTokens = hasMeasuredUsage ? (saved.modelUsed?.inputTokens ?? 0) : fallbackInputTokens
  const outputTokens = hasMeasuredUsage
    ? (saved.modelUsed?.outputTokens ?? 0)
    : fallbackOutputTokens
  const cachedTokens = saved.modelUsed?.cachedInputTokens ?? 0
  const hasRecordedCost =
    typeof saved.modelUsed?.costUsd === 'number' &&
    Number.isFinite(saved.modelUsed.costUsd) &&
    saved.modelUsed.costUsd >= 0
  const estimatedCost = hasRecordedCost
    ? saved.modelUsed!.costUsd!
    : saved.modelUsed?.modelId
      ? computeUsageEventCost({
          agent: bot.agent,
          providerId: saved.modelUsed.providerId,
          model: saved.modelUsed.modelId,
          tierOverride: costTier,
          overrides: [],
          inputTokens,
          outputTokens,
          ...(cachedTokens > 0 ? { cacheReadTokens: cachedTokens } : {}),
          tokensEstimated: !hasMeasuredUsage,
          isModelFabric: true
        }).costUsd
      : 0
  return {
    executionMode: 'direct_http',
    botId: bot.id,
    modelUsed: saved.modelUsed?.modelId
      ? `${saved.modelUsed.providerId ?? 'fabric'}@${saved.modelUsed.modelId}`
      : null,
    sessionId: null,
    delegationId: null,
    output: {
      summary: summaryText,
      artifactId: saved.artifactId,
      ...(dataPart?.kind === 'data' ? dataPart.data : {})
    },
    artifactIds: [saved.artifactId],
    verification: saved.verification,
    costUsd: estimatedCost,
    ...(hasMeasuredUsage || saved.modelUsed?.modelId
      ? {
          usage: {
            inputTokens,
            outputTokens,
            ...(cachedTokens > 0 ? { cachedTokens } : {}),
            ...(!hasMeasuredUsage ? { estimated: true } : {})
          }
        }
      : {})
  }
}
