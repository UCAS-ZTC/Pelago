// An employee turns a request into a whole plan: names and tools are checked against what is really there, the
// workflow is built from it, and the plan waits for its owner. The native `pipeline_create` tool and
// `pelago bot pipeline create` both end here.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import type { PelagoPipelineDefinition } from '../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineSequenceNodeSchema } from '../../shared/ztc-bots/pelago-pipeline-node-schema'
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
import { hasTurnReadExternalContent } from './pelago-direct-turn-external-reads'
import { PELAGO_MAX_SCHEDULED_PIPELINES } from '../bots/pelago-pipelines/pelago-pipeline-scheduler'
import { pipelineUpsertScope } from '../bots/pelago-pipelines/pelago-pipeline-upsert-scope'
import { handInWorkflowPlan } from '../bots/pelago-pipelines/pelago-workflow-draft-save'
import { readZtcSharedDefaults } from '../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { resolveActiveOrgPreambleLocale } from '../bots/ztc-shared/ztc-shared-topics-preamble'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { CreateCollabPipelineInput } from './pelago-direct-collab-pipeline-create-args'
import { formatWorkflowPlanText } from './pelago-direct-collab-pipeline-create-format'
import { resolvePlanSteps } from './pelago-direct-collab-pipeline-create-steps'

const DEFAULT_MAX_COST_USD = 2

export function resolveOwnerWorkflowLocale(runtime: OrcaRuntimeService): SimpleWorkflowLocale {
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

type Target = {
  pipelineId: string
  existing: PelagoPipelineDefinition | null
  /** Its plan waits already and is replaced by this one. */
  revises: boolean
}

/** The workflow or waiting plan this one changes: the one named, else this employee's own of the same name. */
async function targetOf(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  input: CreateCollabPipelineInput,
  allDefs: readonly PelagoPipelineDefinition[],
  locale: SimpleWorkflowLocale
): Promise<Target> {
  const drafts = await runtime.pelagoPipelines.listDrafts()
  const nameOfOwner = (botId: string | null): string | null =>
    runtime.bots.list().find((bot) => bot.id === botId)?.name ?? null
  if (input.pipelineId) {
    const existing = allDefs.find((def) => def.pipelineId === input.pipelineId) ?? null
    const draft = drafts.find((entry) => entry.pipelineId === input.pipelineId) ?? null
    const owner = existing ? existing.ownerBotId : (draft?.createdByBotId ?? null)
    if (!existing && !draft) {
      throw new Error(
        `"pipeline_id": there is no plan or workflow "${input.pipelineId}". Leave it out for a new one.`
      )
    }
    if (owner !== callerBot.id) {
      throw new Error(
        `"pipeline_id": this workflow belongs to ${nameOfOwner(owner) ?? 'the owner'}, so only they can change it.`
      )
    }
    return { pipelineId: input.pipelineId, existing, revises: draft !== null }
  }
  const key = input.name.trim().toLowerCase()
  const same = [
    ...allDefs.map((def) => ({ id: def.pipelineId, name: def.name, owner: def.ownerBotId })),
    ...drafts.map((entry) => ({
      id: entry.pipelineId,
      name: entry.name,
      owner: entry.createdByBotId as string | null
    }))
  ].filter((entry) => entry.name.trim().toLowerCase() === key)
  const other = same.find((entry) => entry.owner !== callerBot.id)
  if (other) {
    const by = nameOfOwner(other.owner)
    throw new Error(
      locale === 'zh'
        ? `已经存在由${by ? `「${by}」` : '其他人'}创建的同名工作流程「${other.name}」，不会覆盖。请换一个名称。`
        : locale === 'zh-Hant'
          ? `已經存在由${by ? `「${by}」` : '其他人'}建立的同名工作流程「${other.name}」，不會覆蓋。請換一個名稱。`
          : `A workflow named "${other.name}" already exists and belongs to ${by ? `"${by}"` : 'another owner'}, so it will not be overwritten. Please choose a different name.`
    )
  }
  const pipelineId = same[0]?.id ?? `pipe_${randomUUID().replace(/-/g, '').slice(0, 8)}`
  return {
    pipelineId,
    existing: allDefs.find((def) => def.pipelineId === pipelineId) ?? null,
    revises: drafts.some((entry) => entry.pipelineId === pipelineId)
  }
}

/** Whether this employee may propose such a workflow at all; a refusal stays one, the owner is not asked. */
async function assertMayPropose(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  definition: PelagoPipelineDefinition,
  existing: PelagoPipelineDefinition | null,
  allDefs: readonly PelagoPipelineDefinition[]
): Promise<void> {
  const [scope, defaults, departments, rawDelegation] = await Promise.all([
    pipelineUpsertScope(runtime, {
      allDefs,
      pipelineId: definition.pipelineId,
      rootNode: definition.rootNode,
      schedule: definition.schedule ?? null,
      existing,
      ownerBotId: callerBot.id
    }),
    readZtcSharedDefaults().catch(() => null),
    runtime.pelagoOrg.listDepartments().catch(() => []),
    runtime.pelagoOrg.findActiveDelegationForSession(sessionId).catch(() => null)
  ])
  const activeDelegation = rawDelegation?.assigneeBotId === callerBot.id ? rawDelegation : null
  const gate = evaluatePelagoGovernanceAccess({
    isOwnerCaller: false,
    callerBot,
    turnActsForOwner: true,
    ownerIsAsking: ownerIsAskingInChat(runtime, sessionId, activeDelegation, {
      forSelfWorkflowCreate: true,
      turnReadExternalContent: hasTurnReadExternalContent(sessionId)
    }),
    bots: runtime.bots.list(),
    departments,
    policy: defaults?.governancePolicy ?? 'approval',
    activeDelegation,
    request: {
      ...scope.request,
      pipelineSharesOnlyCards: !JSON.stringify(existing?.rootNode ?? null).includes('append_memory')
    }
  })
  if (gate.verdict === 'deny') {
    throw new Error(gate.message)
  }
}

export async function createCollabPipeline(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: CreateCollabPipelineInput
): Promise<Record<string, unknown>> {
  const locale = resolveOwnerWorkflowLocale(runtime)
  // Everybody and everything the plan names is looked up before any workflow is read or written.
  const { steps, grants, notes } = await resolvePlanSteps(runtime, input, locale)
  const allDefs = await runtime.pelagoPipelines.listDefinitions(false)
  const { pipelineId, existing, revises } = await targetOf(
    runtime,
    callerBot,
    input,
    allDefs,
    locale
  )
  const maxTotalCostUsd = existing ? existing.maxTotalCostUsd : DEFAULT_MAX_COST_USD
  const built = buildSimpleWorkflowDefinition({
    pipelineId,
    name: input.name,
    description: input.goal,
    goal: input.goal,
    steps,
    cautions: input.cautions,
    assumptions: [...input.assumptions, ...notes],
    questions: input.questions,
    showOnHome: input.showOnHome,
    reportInChat: input.reportInChat,
    schedule: input.schedule,
    ...(input.timezone ? { timezone: input.timezone } : {}),
    locale,
    ownerBotId: callerBot.id,
    maxTotalCostUsd
  })
  const checked = PelagoPipelineSequenceNodeSchema.safeParse(built.rootNode)
  if (!checked.success) {
    const [issue] = checked.error.issues
    throw new Error(`The plan is too long for one step: ${issue?.path.join('.')} ${issue?.message}`)
  }
  if (built.schedule && !existing?.schedule?.enabled) {
    const scheduled = allDefs.filter((def) => def.schedule?.enabled === true).length
    if (scheduled >= PELAGO_MAX_SCHEDULED_PIPELINES) {
      throw new Error(
        `Maximum number of scheduled pipelines (${PELAGO_MAX_SCHEDULED_PIPELINES}) reached.`
      )
    }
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
    maxTotalCostUsd,
    // Null: what its steps need.
    maxDurationMs: existing?.maxDurationMs ?? null,
    maxConcurrentRuns: existing?.maxConcurrentRuns ?? 2,
    cooldownMs: existing?.cooldownMs ?? 0,
    ownerBotId: callerBot.id,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now
  }
  await assertMayPropose(runtime, callerBot, sessionId, definition, existing, allDefs)

  const draft = await handInWorkflowPlan(runtime, {
    definition,
    plan: built.plan,
    toolGrants: grants,
    replacesVersion: existing?.version ?? null,
    bot: callerBot,
    sessionId
  })
  return {
    ok: true,
    waitsForOwner: true,
    pipelineId,
    revision: draft.revision,
    name: draft.name,
    changesActiveWorkflow: existing !== null,
    text: formatWorkflowPlanText({
      locale,
      draft,
      steps: built.stepSummaries,
      revises,
      notes
    })
  }
}
