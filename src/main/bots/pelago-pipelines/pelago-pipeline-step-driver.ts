// Dual-track Agent Step Driver (`direct_http` / `delegation` / `headless` + native `extract_grounded`) for SOP Pipelines.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { clampTier } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
import {
  PELAGO_PIPELINE_DEFAULT_STEP_TIMEOUT_MS,
  type PelagoPipelineAgentStepNode,
  type PelagoPipelineModelOverride,
  type PelagoPipelineResolvedExecutionMode,
  type PelagoPipelineRun,
  type PelagoPipelineStepUsage
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoVerificationSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { extractZtcStructuredResult } from '../../../shared/ztc-events/ztc-event-matcher'
import {
  hasForbiddenJsonKey,
  renderSafePromptFromContext
} from '../../../shared/ztc-events/ztc-json-path-evaluator'
import { stopChat } from '../../external-conversations/external-conversation-chat'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { startBotSession } from '../bot-chat-session'
import { requireStructuredHost } from '../bot-structured-host'
import { evaluateLayeredBotBudgetStatus } from '../pelago-model-routing/pelago-layered-budget'
import { getHostModelLedgerStore } from '../pelago-model-routing/pelago-model-ledger-store'
import { loadEffectiveModelPolicyForBot } from '../pelago-model-routing/pelago-model-router-runtime'
import { tryExecuteDirectHttpPipelineStep } from './pelago-pipeline-direct-step'
import { tryExecuteGroundedExtractStep } from './pelago-pipeline-extract-step'
import { aggregateVerificationSummaries } from './pelago-pipeline-gates'

export type StepDriverOutcome = {
  executionMode: PelagoPipelineResolvedExecutionMode
  botId: string
  modelUsed: string | null
  sessionId: string | null
  delegationId: string | null
  output: Record<string, unknown>
  artifactIds: string[]
  verification: PelagoVerificationSummary | null
  costUsd: number
  usage?: PelagoPipelineStepUsage | null
}

export type StepSessionWaiter = (
  botId: string,
  sessionId: string,
  timeoutMs: number,
  signal: AbortSignal
) => Promise<{
  ok: boolean
  text: string
  structuredResult: Record<string, unknown> | null
  error?: string
}>

export function resolveModelOverrideForStep(
  overrides: readonly PelagoPipelineModelOverride[],
  nodeId: string,
  botId: string
): PelagoPipelineModelOverride | null {
  return (
    overrides.find((o) => o.targetKind === 'step' && o.targetId === nodeId) ??
    overrides.find((o) => o.targetKind === 'bot' && o.targetId === botId) ??
    overrides.find((o) => o.targetKind === 'all') ??
    null
  )
}

function scrubStructuredValue(value: unknown, secrets: readonly string[], depth = 8): unknown {
  if (depth < 0) {
    return null
  }
  if (typeof value === 'string') {
    return scrubDirectToolText(value, secrets)
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubStructuredValue(item, secrets, depth - 1))
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (k !== '__proto__' && k !== 'constructor' && k !== 'prototype') {
        out[k] = scrubStructuredValue(v, secrets, depth - 1)
      }
    }
    return out
  }
  return value
}

function parseJsonOrTextOutput(rawText: string): Record<string, unknown> {
  const fenced = extractZtcStructuredResult(rawText)
  if (fenced && !hasForbiddenJsonKey(fenced)) {
    return {
      ...fenced,
      summary: typeof fenced.summary === 'string' ? fenced.summary : rawText.slice(0, 2_000)
    }
  }
  const trimmed = rawText.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        !hasForbiddenJsonKey(parsed)
      ) {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified plain JSON object.
        const obj = parsed as Record<string, unknown>
        return {
          ...obj,
          summary: typeof obj.summary === 'string' ? obj.summary : trimmed.slice(0, 2_000)
        }
      }
    } catch {
      // Plain text response.
    }
  }
  return { summary: rawText, text: rawText }
}

function shouldPreferDelegation(node: PelagoPipelineAgentStepNode): boolean {
  if (node.executionMode === 'delegation' || node.executionMode === 'headless') {
    return true
  }
  if (node.executionMode === 'direct_http') {
    return false
  }
  return node.specialty === 'coding' || node.specialty === 'debugging'
}

export async function executePipelineAgentStep(args: {
  runtime: OrcaRuntimeService
  run: PelagoPipelineRun
  node: PelagoPipelineAgentStepNode
  stepExecId: string
  evalRoot: Record<string, unknown>
  departments: readonly PelagoDepartmentRecord[]
  signal: AbortSignal
  onSessionBound: (sessionId: string, botId: string) => Promise<void>
  waitForSessionTurn: StepSessionWaiter
}): Promise<StepDriverOutcome> {
  const { runtime, run, node, stepExecId, evalRoot, signal } = args
  if (signal.aborted) {
    throw new Error(
      signal.reason instanceof Error ? signal.reason.message : 'Pipeline step aborted.'
    )
  }
  const bot: Bot | null = resolveDynamicOrgBotTarget(
    runtime.bots.list(),
    node.botTarget,
    run.initiatedByBotId,
    args.departments
  )
  if (!bot) {
    throw new Error(`Step "${node.title}" target bot not found: ${node.botTarget}`)
  }
  if (bot.paused) {
    throw new Error(`Step "${node.title}" cannot run because bot "${bot.name}" is paused.`)
  }
  const policy = await loadEffectiveModelPolicyForBot(runtime, bot)
  const layeredBudget = evaluateLayeredBotBudgetStatus({
    bot,
    companyPolicy: policy.company,
    departments: policy.departments,
    departmentsUnavailable: policy.departmentsUnavailable,
    allBots: runtime.bots.list(),
    effectiveBudget: policy.effective.budget
  })
  if (layeredBudget.hardLocked) {
    throw new Error(
      `Bot "${bot.name}" hit budget hard cap (${layeredBudget.reasons.join('; ') || 'hard cap'}).`
    )
  }
  const policyCeiling = run.actsForOwner
    ? policy.effective.maxTier
    : clampTier(policy.effective.externalMaxTier, policy.effective.maxTier)
  const override = resolveModelOverrideForStep(run.modelOverrides, node.id, bot.id)
  const requestedTier = override ? override.tier : node.tier
  const effectiveTier = requestedTier ? clampTier(requestedTier, policyCeiling) : undefined
  const effectiveModelSpec = override ? override.modelSpec : node.modelSpec
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const timeoutMs = node.timeoutMs ?? PELAGO_PIPELINE_DEFAULT_STEP_TIMEOUT_MS
  const prompt = renderSafePromptFromContext(node.promptTemplate, evalRoot)
  const extracted = await tryExecuteGroundedExtractStep({
    runtime,
    run,
    node,
    bot,
    stepExecId,
    evalRoot,
    prompt,
    policy: policy.effective,
    companyPolicy: policy.company,
    departments: policy.departments,
    departmentsUnavailable: policy.departmentsUnavailable,
    effectiveTier,
    effectiveModelSpec,
    vaultSecrets,
    signal
  })
  if (extracted) {
    return extracted
  }

  if (!shouldPreferDelegation(node)) {
    const direct = await tryExecuteDirectHttpPipelineStep({
      runtime,
      run,
      node,
      bot,
      stepExecId,
      prompt,
      policyCeiling,
      effectiveTier,
      effectiveModelSpec,
      timeoutMs,
      vaultSecrets,
      signal,
      parseOutput: parseJsonOrTextOutput
    })
    if (direct) {
      return direct
    }
  }

  if (run.dryRunSinks) {
    throw new Error(
      `Dry-run eval sandbox cannot launch tool-capable session for step "${node.title}". Use direct_http or verified_artifact mode for replayable steps.`
    )
  }
  if (!run.actsForOwner) {
    throw new Error(
      `External pipeline run cannot launch tool-capable bot session for step "${node.title}". Configure direct_http mode for external/A2A pipelines.`
    )
  }

  // Tool-capable background bot session: strictly preserves `actsForOwner` provenance.
  const stepStartedAtMs = Date.now()
  const actsFor = run.actsForOwner
    ? { actsFor: [...OWNER_ACTS_FOR] }
    : { actsFor: [{ kind: 'unknown' as const }] }
  const sessionId = await startBotSession(runtime, bot, {
    background: true,
    actsFor,
    message: {
      text: prompt,
      clientMessageId: `pelago-pipe-${stepExecId}-${randomUUID().slice(0, 8)}`
    }
  })
  await args.onSessionBound(sessionId, bot.id)

  const onAbort = () => {
    void requireStructuredHost(runtime)
      .then((host) => stopChat(host, { sessionId }))
      .catch(() => undefined)
  }
  if (signal.aborted) {
    onAbort()
    throw new Error(
      signal.reason instanceof Error ? signal.reason.message : 'Pipeline step aborted.'
    )
  }
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    const settled = await args.waitForSessionTurn(bot.id, sessionId, timeoutMs, signal)
    if (!settled.ok) {
      if (settled.error && /timed out/i.test(settled.error)) {
        onAbort()
      }
      throw new Error(settled.error || `Bot "${bot.name}" step failed.`)
    }
    const cleanText = scrubDirectToolText(settled.text, vaultSecrets)
    const scrubbedStructured =
      settled.structuredResult && !hasForbiddenJsonKey(settled.structuredResult)
        ? scrubStructuredValue(settled.structuredResult, vaultSecrets)
        : null
    const output =
      scrubbedStructured &&
      typeof scrubbedStructured === 'object' &&
      !Array.isArray(scrubbedStructured)
        ? { ...scrubbedStructured, summary: cleanText.slice(0, 2_000) }
        : parseJsonOrTextOutput(cleanText)
    const sessionArtifacts = await runtime.pelagoArtifacts
      .list({ sessionId, limit: 20 })
      .catch(() => [])
    let sessionCostUsd = 0
    try {
      sessionCostUsd = getHostModelLedgerStore().readSessionSpendUsd(
        sessionId,
        Math.max(0, stepStartedAtMs - 1_000)
      )
    } catch {
      sessionCostUsd = 0
    }
    return {
      executionMode: node.executionMode === 'headless' ? 'headless' : 'delegation',
      botId: bot.id,
      modelUsed: bot.launch?.model ?? bot.agent,
      sessionId,
      delegationId: null,
      output,
      artifactIds: sessionArtifacts.map((a) => a.artifactId),
      verification: aggregateVerificationSummaries(sessionArtifacts.map((a) => a.verification)),
      costUsd: sessionCostUsd
    }
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}
