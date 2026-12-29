// Governed workflow creation & optional test-run handler for Pelago Direct's `pipeline_create` tool.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import { validatePipelineAstStructure } from '../../shared/ztc-bots/pelago-pipeline-ast-checks'
import type { PelagoPipelineDefinition } from '../../shared/ztc-bots/pelago-pipeline-contract'
import {
  PelagoPipelineScheduleSchema,
  PelagoPipelineSequenceNodeSchema
} from '../../shared/ztc-bots/pelago-pipeline-node-schema'
import {
  buildSimpleWorkflowDefinition,
  type SimpleWorkflowLocale
} from '../../shared/ztc-bots/pelago-simple-workflow'
import { evaluatePelagoGovernanceAccess } from '../bots/pelago-org/pelago-governance-gate'
import {
  normalizeHostDigestLocale,
  resolveHostDigestLocale
} from '../bots/pelago-org/pelago-operating-digest-labels'
import { ownerIsAskingInChat } from '../bots/pelago-org/pelago-unattended-work'
import { PELAGO_MAX_SCHEDULED_PIPELINES } from '../bots/pelago-pipelines/pelago-pipeline-scheduler'
import {
  analyzePipelineSecurityScope,
  isReferencedByScheduledPipeline,
  isReferencedByTrustedToolEventRule
} from '../bots/pelago-pipelines/pelago-pipeline-security-scope'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { resolveActiveOrgPreambleLocale } from '../bots/ztc-shared/ztc-shared-topics-preamble'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { CreateCollabPipelineInput } from './pelago-direct-collab-pipeline-create-args'
import {
  formatWorkflowOutcomeText,
  resolveEmployeeByName
} from './pelago-direct-collab-pipeline-create-format'
import { runCollabPipeline } from './pelago-direct-collab-pipeline-ops'

function resolveOwnerWorkflowLocale(runtime: OrcaRuntimeService): SimpleWorkflowLocale {
  try {
    const rt = runtime as unknown as {
      store?: { getSettings?: () => { uiLanguage?: string } }
      requireStore?: () => { getSettings?: () => { uiLanguage?: string } }
    }
    const raw = (rt.store?.getSettings?.() ?? rt.requireStore?.()?.getSettings?.())?.uiLanguage
    if (raw && raw.trim().startsWith('plugin:')) {
      return normalizeHostDigestLocale(resolveActiveOrgPreambleLocale(raw))
    }
  } catch {
    // Fall back to unified host digest locale resolver.
  }
  return resolveHostDigestLocale(runtime)
}

export async function createCollabPipeline(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: CreateCollabPipelineInput
): Promise<Record<string, unknown>> {
  const locale = resolveOwnerWorkflowLocale(runtime)
  const bots = runtime.bots.list()

  // Resolve and validate every employee name before reading/writing any workflow state.
  const resolvedSteps = input.steps.map((step) => {
    const worker = resolveEmployeeByName(bots, step.employee, locale)
    const reviewer = step.review ? resolveEmployeeByName(bots, step.review.employee, locale) : null
    return {
      employeeBotId: worker.id,
      employeeName: worker.name,
      task: step.task,
      title: step.title,
      askOwnerAfter: step.askOwnerAfter === true,
      ...(step.review && reviewer
        ? {
            review: {
              employeeBotId: reviewer.id,
              employeeName: reviewer.name,
              criteria: step.review.criteria,
              maxRounds: step.review.maxRounds,
              ifStillFailing: step.review.ifStillFailing
            }
          }
        : {})
    }
  })

  const allDefs = await runtime.pelagoPipelines.listDefinitions(false)
  const targetNameKey = input.name.trim().toLowerCase()
  const sameNameDefs = allDefs.filter((d) => d.name.trim().toLowerCase() === targetNameKey)
  const otherOwnerDef = sameNameDefs.find((d) => d.ownerBotId !== callerBot.id)
  if (otherOwnerDef) {
    const ownerBot = otherOwnerDef.ownerBotId
      ? bots.find((b) => b.id === otherOwnerDef.ownerBotId)
      : null
    throw new Error(
      locale === 'zh'
        ? `已经存在由${ownerBot ? `「${ownerBot.name}」` : '其他人'}创建的同名工作流程「${otherOwnerDef.name}」，不会覆盖。请换一个名称。`
        : locale === 'zh-Hant'
          ? `已經存在由${ownerBot ? `「${ownerBot.name}」` : '其他人'}建立的同名工作流程「${otherOwnerDef.name}」，不會覆蓋。請換一個名稱。`
          : `A workflow named "${otherOwnerDef.name}" already exists and belongs to ${ownerBot ? `"${ownerBot.name}"` : 'another owner'}, so it will not be overwritten. Please choose a different name.`
    )
  }
  const existing = sameNameDefs.find((d) => d.ownerBotId === callerBot.id) ?? null
  const pipelineId = existing?.pipelineId ?? `pipe_${randomUUID().replace(/-/g, '').slice(0, 8)}`

  const built = buildSimpleWorkflowDefinition({
    pipelineId,
    name: input.name,
    description: input.description,
    steps: resolvedSteps,
    questions: input.questions,
    showOnHome: input.showOnHome,
    schedule: input.schedule,
    locale,
    ownerBotId: callerBot.id
  })

  const rootCheck = PelagoPipelineSequenceNodeSchema.safeParse(built.rootNode)
  if (!rootCheck.success) {
    throw new Error(`Generated workflow failed schema validation: ${rootCheck.error.message}`)
  }
  if (built.schedule) {
    const schedCheck = PelagoPipelineScheduleSchema.safeParse(built.schedule)
    if (!schedCheck.success) {
      throw new Error(`Invalid workflow schedule: ${schedCheck.error.message}`)
    }
  }
  const astErr = validatePipelineAstStructure(built.rootNode, built.defaultState, pipelineId)
  if (astErr) {
    throw new Error(astErr)
  }

  if (built.schedule?.enabled === true && !existing?.schedule?.enabled) {
    const enabledSchedCount = allDefs.filter((d) => d.schedule?.enabled === true).length
    if (enabledSchedCount >= PELAGO_MAX_SCHEDULED_PIPELINES) {
      throw new Error(
        `Maximum number of scheduled pipelines (${PELAGO_MAX_SCHEDULED_PIPELINES}) reached.`
      )
    }
  }

  const nextScope = analyzePipelineSecurityScope(allDefs, built.rootNode, pipelineId)
  const prevScope = existing
    ? analyzePipelineSecurityScope(allDefs, existing.rootNode, pipelineId)
    : null
  const hasShell = nextScope.hasShell || Boolean(prevScope?.hasShell)
  const hasWriteFile = nextScope.hasWriteFile || Boolean(prevScope?.hasWriteFile)
  const hasIm = nextScope.hasIm || Boolean(prevScope?.hasIm)
  const hasSharedSink = nextScope.hasSharedSink || Boolean(prevScope?.hasSharedSink)
  const hasSubpipeline = nextScope.hasSubpipeline || Boolean(prevScope?.hasSubpipeline)
  const hasRemote = nextScope.hasRemote || Boolean(prevScope?.hasRemote)
  const hasUnresolvedSub =
    nextScope.unresolvedChildIds.length > 0 || (prevScope?.unresolvedChildIds.length ?? 0) > 0
  const referencedByScheduled = existing ? isReferencedByScheduledPipeline(allDefs, pipelineId) : false
  const exposedByA2a = existing
    ? await runtime.pelagoA2a?.isPipelineExposed?.(allDefs, pipelineId).catch(() => false)
    : false
  const eventRules = existing
    ? await runtime.ztcEvents?.engine?.listRules?.().catch(() => null)
    : []
  const referencedByTrustedRule = existing
    ? eventRules === null
      ? true
      : isReferencedByTrustedToolEventRule(eventRules, allDefs, pipelineId)
    : false
  const hasSchedule = Boolean(
    built.schedule ||
      existing?.schedule ||
      referencedByScheduled ||
      exposedByA2a ||
      referencedByTrustedRule
  )
  const targets = [...new Set([...nextScope.botTargets, ...(prevScope ? prevScope.botTargets : [])])]

  const [defaults, departments, rawDelegation] = await Promise.all([
    readZtcSharedDefaults().catch(() => null),
    runtime.pelagoOrg.listDepartments().catch(() => []),
    runtime.pelagoOrg.findActiveDelegationForSession(sessionId).catch(() => null)
  ])
  const activeDelegation =
    rawDelegation && rawDelegation.assigneeBotId === callerBot.id ? rawDelegation : null
  const gate = evaluatePelagoGovernanceAccess({
    isOwnerCaller: false,
    callerBot,
    turnActsForOwner: true,
    ownerIsAsking: ownerIsAskingInChat(runtime, sessionId, activeDelegation),
    bots,
    departments,
    policy: defaults?.governancePolicy ?? 'approval',
    activeDelegation,
    request: {
      action: 'pipeline.upsert',
      pipelineContainsShell: hasShell,
      pipelineContainsWriteFile: hasWriteFile,
      pipelineContainsImSink: hasIm,
      pipelineContainsSharedSink: hasSharedSink,
      pipelineSharesOnlyCards: !JSON.stringify(existing?.rootNode ?? null).includes('append_memory'),
      pipelineContainsSchedule: hasSchedule,
      pipelineContainsSubpipeline: hasSubpipeline,
      pipelineContainsRemoteAgent: hasRemote,
      pipelineHasUnresolvedSubpipeline: hasUnresolvedSub,
      pipelineOwnerBotId: callerBot.id,
      pipelineExistingOwnerBotId: existing ? existing.ownerBotId : undefined,
      pipelineBotTargets: targets
    }
  })
  if (gate.verdict === 'deny') {
    throw new Error(gate.message)
  }

  const now = Date.now()
  const definition: PelagoPipelineDefinition = {
    pipelineId,
    name: built.name,
    description: built.description,
    version: existing ? existing.version + 1 : 1,
    enabled: true,
    rootNode: built.rootNode,
    defaultState: built.defaultState,
    defaultWorktreeId: null,
    requiresWorkspace: false,
    schedule: built.schedule,
    maxTotalCostUsd: existing?.maxTotalCostUsd ?? 2,
    maxDurationMs: existing?.maxDurationMs ?? 30 * 60_000,
    maxConcurrentRuns: existing?.maxConcurrentRuns ?? 2,
    cooldownMs: existing?.cooldownMs ?? 0,
    ownerBotId: callerBot.id,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now
  }

  if (gate.verdict === 'propose') {
    const capTags = [
      hasSharedSink ? 'shared sink' : '',
      hasSchedule ? 'schedule' : '',
      definition.maxTotalCostUsd !== null ? `cap $${definition.maxTotalCostUsd}` : ''
    ].filter(Boolean)
    const capSuffix = capTags.length > 0 ? ` (${capTags.join(', ')})` : ''
    const proposal = await runtime.pelagoOrg.createProposal({
      actorBotId: gate.actorBot!.id,
      actorBotName: gate.actorBot!.name,
      authorizedByBotId: gate.authorizedByBotId,
      delegationId: gate.delegationId,
      action: 'pipeline.upsert',
      targetId: pipelineId,
      summary: `${existing ? 'Update' : 'Create'} workflow "${definition.name}"${capSuffix}`,
      reason: null,
      payloadJson: JSON.stringify({ definition, expectedVersion: existing?.version ?? 0 })
    })
    return {
      ok: true,
      proposed: true,
      updated: Boolean(existing),
      pipelineId,
      name: definition.name,
      proposalId: proposal.proposalId,
      text: formatWorkflowOutcomeText({
        locale,
        built,
        proposed: true,
        updated: Boolean(existing),
        runNowRequested: input.runNow
      })
    }
  }

  const saved = await runtime.pelagoPipelines.store().upsertDefinition(definition)
  await runtime.pelagoPipelines.syncSchedule()
  await runtime.pelagoOrg.recordAudit({
    actorKind: gate.actorKind,
    actorBotId: gate.actorBot?.id ?? null,
    actorBotName: gate.actorBot?.name ?? null,
    authorizedByBotId: gate.authorizedByBotId,
    delegationId: gate.delegationId,
    action: 'pipeline.upsert',
    targetId: saved.pipelineId,
    summary: `${existing ? 'Updated' : 'Created'} workflow "${saved.name}" v${saved.version}`,
    reason: null,
    beforeJson: JSON.stringify({ pipeline: existing }),
    afterJson: JSON.stringify({ pipeline: saved })
  })
  runtime.notifyBotsChanged({ kinds: ['pipelines'] })

  let runId: string | undefined
  let runError: string | undefined
  if (input.runNow) {
    try {
      const started = await runCollabPipeline(runtime, callerBot, sessionId, {
        pipelineId: saved.pipelineId
      })
      if (typeof started.runId === 'string') {
        runId = started.runId
      }
    } catch (err) {
      runError = err instanceof Error ? err.message : String(err)
    }
  }

  return {
    ok: true,
    proposed: false,
    updated: Boolean(existing),
    pipelineId: saved.pipelineId,
    version: saved.version,
    name: saved.name,
    ...(runId ? { runId } : {}),
    ...(runError ? { runError } : {}),
    text: formatWorkflowOutcomeText({
      locale,
      built,
      proposed: false,
      updated: Boolean(existing),
      runNowRequested: input.runNow,
      runId,
      runError
    })
  }
}
