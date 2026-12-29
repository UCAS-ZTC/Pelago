// Broken-reference checks for workflow definitions, AST steps, subpipelines, and step sinks.
// Skips any check whose target catalog was not read (null) so read failures never become false "missing" reports.
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { resolveDepartmentBySelector } from '../../../shared/ztc-bots/pelago-department-tree'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode,
  PelagoPipelineStepSink
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  PelagoRestartCheckActionTarget,
  PelagoRestartCheckKind
} from '../../../shared/ztc-bots/pelago-restart-check-contract'

export type RestartCheckBotIndex = {
  hasConcreteBot: (target: string) => boolean
  hasChief: boolean
}

export type SelectorCheckResult =
  | { ok: true }
  | { ok: false; missingKind: 'employee' | 'department'; detail: string }

export type AddReferenceFindingFn = (input: {
  id: string
  kind: PelagoRestartCheckKind
  subjectName: string
  stepName?: string | null
  actionTarget: PelagoRestartCheckActionTarget
  technicalDetail: string
  fingerprintParts: readonly (string | number | null | undefined)[]
}) => void

export function checkBotOrDepartmentSelector(
  rawTarget: string,
  botIndex: RestartCheckBotIndex | null,
  departments: readonly PelagoDepartmentRecord[] | null
): SelectorCheckResult {
  const trimmed = rawTarget.trim()
  if (!trimmed) {
    return botIndex ? { ok: false, missingKind: 'employee', detail: 'empty target' } : { ok: true }
  }
  const lower = trimmed.toLowerCase()
  // Relative selectors depend on the firing actor at runtime; never false-positive statically.
  if (lower === '$manager' || lower === '$dept_head') {
    return { ok: true }
  }
  if (lower === '$chief') {
    if (!botIndex) {
      return { ok: true }
    }
    return botIndex.hasChief
      ? { ok: true }
      : { ok: false, missingKind: 'employee', detail: 'target=$chief (no chief assigned)' }
  }
  if (lower.startsWith('dept:')) {
    if (departments === null) {
      return { ok: true }
    }
    const selector = trimmed.slice(5).trim()
    if (!selector || !resolveDepartmentBySelector(departments, selector)) {
      return { ok: false, missingKind: 'department', detail: `target=${trimmed}` }
    }
    return { ok: true }
  }
  if (!botIndex) {
    return { ok: true }
  }
  if (!botIndex.hasConcreteBot(trimmed)) {
    return { ok: false, missingKind: 'employee', detail: `target=${trimmed}` }
  }
  return { ok: true }
}

function walkPipeline(node: PelagoPipelineNode, visit: (current: PelagoPipelineNode) => void): void {
  visit(node)
  if (node.kind === 'sequence') {
    for (const child of node.steps) {
      walkPipeline(child, visit)
    }
  } else if (node.kind === 'parallel') {
    for (const branch of node.branches) {
      walkPipeline(branch, visit)
    }
  } else if (node.kind === 'loop') {
    for (const child of node.body) {
      walkPipeline(child, visit)
    }
  } else if (node.kind === 'branch') {
    for (const child of node.thenSteps) {
      walkPipeline(child, visit)
    }
    for (const child of node.elseSteps ?? []) {
      walkPipeline(child, visit)
    }
  }
}

function checkSinks(
  pipeline: PelagoPipelineDefinition,
  stepTitle: string,
  stepId: string,
  sinks: readonly PelagoPipelineStepSink[] | undefined,
  botIndex: RestartCheckBotIndex | null,
  deptIds: ReadonlySet<string> | null,
  addFinding: AddReferenceFindingFn
): void {
  for (const sink of sinks ?? []) {
    if (sink.kind === 'append_memory') {
      if (
        sink.scope === 'department' &&
        sink.departmentId &&
        deptIds !== null &&
        !deptIds.has(sink.departmentId)
      ) {
        addFinding({
          id: `ref:workflow:${pipeline.pipelineId}:step:${stepId}:dept`,
          kind: 'workflow_step_missing_department',
          subjectName: pipeline.name,
          stepName: stepTitle,
          actionTarget: { kind: 'workflow', pipelineId: pipeline.pipelineId },
          technicalDetail: `pipeline=${pipeline.pipelineId} step=${stepId} sink=append_memory department=${sink.departmentId}`,
          fingerprintParts: [pipeline.pipelineId, stepId, 'dept', sink.departmentId]
        })
      }
      if (
        sink.scope === 'bot' &&
        sink.botId &&
        botIndex !== null &&
        !botIndex.hasConcreteBot(sink.botId)
      ) {
        addFinding({
          id: `ref:workflow:${pipeline.pipelineId}:step:${stepId}:sink_bot`,
          kind: 'workflow_step_missing_employee',
          subjectName: pipeline.name,
          stepName: stepTitle,
          actionTarget: { kind: 'workflow', pipelineId: pipeline.pipelineId },
          technicalDetail: `pipeline=${pipeline.pipelineId} step=${stepId} sink=append_memory bot=${sink.botId}`,
          fingerprintParts: [pipeline.pipelineId, stepId, 'sink_bot', sink.botId]
        })
      }
    }
    if (
      (sink.kind === 'upsert_card' || sink.kind === 'patch_card') &&
      !sink.shared &&
      sink.ownerBotId &&
      sink.ownerBotId !== 'shared' &&
      botIndex !== null &&
      !botIndex.hasConcreteBot(sink.ownerBotId)
    ) {
      addFinding({
        id: `ref:workflow:${pipeline.pipelineId}:step:${stepId}:card_bot`,
        kind: 'workflow_step_missing_employee',
        subjectName: pipeline.name,
        stepName: stepTitle,
        actionTarget: { kind: 'workflow', pipelineId: pipeline.pipelineId },
        technicalDetail: `pipeline=${pipeline.pipelineId} step=${stepId} sink=${sink.kind} owner=${sink.ownerBotId}`,
        fingerprintParts: [pipeline.pipelineId, stepId, 'card_bot', sink.ownerBotId]
      })
    }
  }
}

export function collectWorkflowReferenceFindings(input: {
  pipelines: readonly PelagoPipelineDefinition[] | null
  departments: readonly PelagoDepartmentRecord[] | null
  botIndex: RestartCheckBotIndex | null
  deptIds: ReadonlySet<string> | null
  pipelineIds: ReadonlySet<string> | null
  addFinding: AddReferenceFindingFn
}): void {
  const { pipelines, departments, botIndex, deptIds, pipelineIds, addFinding } = input
  if (pipelines === null) {
    return
  }
  for (const pipeline of pipelines) {
    if (!pipeline.enabled) {
      continue
    }
    if (pipeline.ownerBotId && botIndex !== null && !botIndex.hasConcreteBot(pipeline.ownerBotId)) {
      addFinding({
        id: `ref:workflow:${pipeline.pipelineId}:owner`,
        kind: 'workflow_owner_missing_employee',
        subjectName: pipeline.name,
        actionTarget: { kind: 'workflow', pipelineId: pipeline.pipelineId },
        technicalDetail: `pipeline=${pipeline.pipelineId} owner=${pipeline.ownerBotId}`,
        fingerprintParts: [pipeline.pipelineId, 'owner', pipeline.ownerBotId]
      })
    }
    walkPipeline(pipeline.rootNode, (node) => {
      if (node.kind === 'agent_step') {
        const res = checkBotOrDepartmentSelector(node.botTarget, botIndex, departments)
        if (!res.ok) {
          addFinding({
            id: `ref:workflow:${pipeline.pipelineId}:step:${node.id}:${res.missingKind}`,
            kind:
              res.missingKind === 'department'
                ? 'workflow_step_missing_department'
                : 'workflow_step_missing_employee',
            subjectName: pipeline.name,
            stepName: node.title,
            actionTarget: { kind: 'workflow', pipelineId: pipeline.pipelineId },
            technicalDetail: `pipeline=${pipeline.pipelineId} step=${node.id} ${res.detail}`,
            fingerprintParts: [pipeline.pipelineId, node.id, node.botTarget]
          })
        }
        checkSinks(pipeline, node.title, node.id, node.sinks, botIndex, deptIds, addFinding)
      } else if (node.kind === 'remote_agent_step') {
        checkSinks(pipeline, node.title, node.id, node.sinks, botIndex, deptIds, addFinding)
      } else if (node.kind === 'subpipeline' && pipelineIds !== null && !pipelineIds.has(node.pipelineId)) {
        addFinding({
          id: `ref:workflow:${pipeline.pipelineId}:step:${node.id}:workflow`,
          kind: 'workflow_step_missing_workflow',
          subjectName: pipeline.name,
          stepName: node.title,
          actionTarget: { kind: 'workflow', pipelineId: pipeline.pipelineId },
          technicalDetail: `pipeline=${pipeline.pipelineId} step=${node.id} subpipeline=${node.pipelineId}`,
          fingerprintParts: [pipeline.pipelineId, node.id, node.pipelineId]
        })
      } else if (node.kind === 'loop' && node.escalateBotTarget) {
        const res = checkBotOrDepartmentSelector(node.escalateBotTarget, botIndex, departments)
        if (!res.ok) {
          addFinding({
            id: `ref:workflow:${pipeline.pipelineId}:step:${node.id}:escalate`,
            kind:
              res.missingKind === 'department'
                ? 'workflow_step_missing_department'
                : 'workflow_step_missing_employee',
            subjectName: pipeline.name,
            stepName: node.title,
            actionTarget: { kind: 'workflow', pipelineId: pipeline.pipelineId },
            technicalDetail: `pipeline=${pipeline.pipelineId} loop=${node.id} escalate=${node.escalateBotTarget}`,
            fingerprintParts: [pipeline.pipelineId, node.id, 'escalate', node.escalateBotTarget]
          })
        }
      }
    })
  }
}
