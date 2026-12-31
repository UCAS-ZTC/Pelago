// Extended reference checks for enabled local scheduled tasks & workflows:
// missing Model Routing Center models (shared validator, skipping external CLI names), invalid next runs
// (skipping one-shot & finished recurring schedules), and paused employees (merged once per paused employee).
import type { Automation } from '../../../shared/automations/automation-definition'
import { hasAutomationSchedule } from '../../../shared/automation-event-triggers'
import { nextAutomationOccurrenceAfter } from '../../../shared/automations/scheduling/automation-schedule-occurrences'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { validatePipelineCron } from '../../../shared/ztc-bots/pelago-pipeline-cron'
import type {
  PelagoRestartCheckFinding,
  PelagoRestartCheckUncheckedPart
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { ProvidersListSnapshot } from '../../model-fabric/model-fabric-provider-store'
import {
  evaluateModelRoutingSelection,
  extractAutomationModelRoutingSelection,
  extractWorkflowStepModelRoutingSelection
} from './pelago-restart-check-model-validation'
import { restartCheckFingerprint, sanitizeRestartCheckText } from './pelago-restart-check-sanitize'
import {
  isFinishedRecurringAutomation,
  resolveConcreteBot,
  resolvePausedTargets,
  walkPipelineNodes
} from './pelago-restart-check-schedule-time'

export { isFinishedRecurringAutomation }

type PausedWorkBucket = {
  bot: Bot
  autoIds: Set<string>
  workflowIds: Set<string>
}

export function collectScheduleAndModelReferenceFindings(input: {
  bots: readonly Bot[] | null
  departments: readonly PelagoDepartmentRecord[] | null
  automations: readonly Automation[] | null
  pipelines: readonly PelagoPipelineDefinition[] | null
  fabricSnap: ProvidersListSnapshot | null
  now: number
}): {
  findings: PelagoRestartCheckFinding[]
  uncheckedParts: PelagoRestartCheckUncheckedPart[]
} {
  const { bots, departments, automations, pipelines, fabricSnap, now } = input
  const botsById = bots ? new Map(bots.map((b) => [b.id, b])) : null
  const providersById = fabricSnap ? new Map(fabricSnap.providers.map((p) => [p.id, p])) : null
  const routeGroups = fabricSnap?.routeGroups ?? []

  const findings: PelagoRestartCheckFinding[] = []
  const uncheckedParts: PelagoRestartCheckUncheckedPart[] = []
  const seenIds = new Set<string>()
  const pausedBuckets = new Map<string, PausedWorkBucket>()
  let sawUnlistedModel = false

  const addFinding = (finding: PelagoRestartCheckFinding) => {
    if (seenIds.has(finding.id)) {
      return
    }
    seenIds.add(finding.id)
    findings.push(finding)
  }

  const recordPausedWork = (bot: Bot, kind: 'auto' | 'workflow', workId: string) => {
    let bucket = pausedBuckets.get(bot.id)
    if (!bucket) {
      bucket = { bot, autoIds: new Set(), workflowIds: new Set() }
      pausedBuckets.set(bot.id, bucket)
    }
    if (kind === 'auto') {
      bucket.autoIds.add(workId)
    } else {
      bucket.workflowIds.add(workId)
    }
  }

  for (const auto of automations ?? []) {
    if (!auto.enabled || auto.executionTargetType !== 'local') {
      continue
    }
    const name = sanitizeRestartCheckText(auto.name, 60) || auto.id
    const assignedBot = auto.bot?.botId && botsById ? (botsById.get(auto.bot.botId) ?? null) : null
    if (assignedBot?.paused) {
      recordPausedWork(assignedBot, 'auto', auto.id)
    }

    if (providersById) {
      const sel = extractAutomationModelRoutingSelection(auto, assignedBot)
      if (sel) {
        const verdict = evaluateModelRoutingSelection(sel, providersById, routeGroups)
        if (verdict.status === 'broken') {
          addFinding({
            id: `ref:automation:${auto.id}:model`,
            fingerprint: restartCheckFingerprint([
              'automation_missing_model',
              auto.id,
              sel.providerId,
              sel.modelId,
              verdict.reason
            ]),
            category: 'broken_reference',
            kind: 'automation_missing_model',
            subjectName: name,
            actionTarget: { kind: 'automation', automationId: auto.id },
            detectedAt: now
          })
        } else if (verdict.status === 'unchecked_unlisted') {
          sawUnlistedModel = true
        }
      }
    }

    // One-shot tasks, event-only tasks, and already-finished recurring tasks are never flagged.
    if (!auto.once && hasAutomationSchedule(auto) && !isFinishedRecurringAutomation(auto, now)) {
      let nextOk = true
      try {
        nextOk = Number.isFinite(
          nextAutomationOccurrenceAfter(auto.rrule, auto.dtstart, now, auto.timezone)
        )
      } catch {
        nextOk = false
      }
      if (!nextOk) {
        addFinding({
          id: `ref:automation:${auto.id}:next_run`,
          fingerprint: restartCheckFingerprint([
            'automation_invalid_next_run',
            auto.id,
            auto.rrule,
            auto.timezone
          ]),
          category: 'broken_reference',
          kind: 'automation_invalid_next_run',
          subjectName: name,
          actionTarget: { kind: 'automation', automationId: auto.id },
          detectedAt: now
        })
      }
    }
  }

  for (const pipe of pipelines ?? []) {
    if (!pipe.enabled) {
      continue
    }
    const name = sanitizeRestartCheckText(pipe.name, 60) || pipe.pipelineId
    if (pipe.ownerBotId && bots && botsById) {
      for (const pausedBot of resolvePausedTargets(pipe.ownerBotId, bots, botsById, departments)) {
        recordPausedWork(pausedBot, 'workflow', pipe.pipelineId)
      }
    }
    walkPipelineNodes(pipe.rootNode, (node) => {
      if (node.kind === 'agent_step') {
        const targetBot =
          bots && botsById ? resolveConcreteBot(node.botTarget, bots, botsById) : null
        if (bots && botsById) {
          for (const pausedBot of resolvePausedTargets(node.botTarget, bots, botsById, departments)) {
            recordPausedWork(pausedBot, 'workflow', pipe.pipelineId)
          }
        }
        if (node.modelSpec && providersById) {
          const sel = extractWorkflowStepModelRoutingSelection(node.modelSpec, targetBot, providersById)
          if (sel) {
            const verdict = evaluateModelRoutingSelection(sel, providersById, routeGroups)
            if (verdict.status === 'broken') {
              addFinding({
                id: `ref:workflow:${pipe.pipelineId}:step:${node.id}:model`,
                fingerprint: restartCheckFingerprint([
                  'workflow_step_missing_model',
                  pipe.pipelineId,
                  node.id,
                  sel.providerId,
                  sel.modelId,
                  verdict.reason
                ]),
                category: 'broken_reference',
                kind: 'workflow_step_missing_model',
                subjectName: name,
                stepName: sanitizeRestartCheckText(node.title, 48),
                actionTarget: { kind: 'workflow', pipelineId: pipe.pipelineId },
                detectedAt: now
              })
            } else if (verdict.status === 'unchecked_unlisted') {
              sawUnlistedModel = true
            }
          }
        }
      } else if (node.kind === 'loop' && node.escalateBotTarget && bots && botsById) {
        for (const pausedBot of resolvePausedTargets(
          node.escalateBotTarget,
          bots,
          botsById,
          departments
        )) {
          recordPausedWork(pausedBot, 'workflow', pipe.pipelineId)
        }
      }
    })

    if (pipe.schedule?.enabled) {
      const cronCheck = validatePipelineCron(pipe.schedule.cron, pipe.schedule.timezone, now)
      if (!cronCheck.ok) {
        addFinding({
          id: `ref:workflow:${pipe.pipelineId}:next_run`,
          fingerprint: restartCheckFingerprint([
            'workflow_invalid_next_run',
            pipe.pipelineId,
            pipe.schedule.cron,
            pipe.schedule.timezone
          ]),
          category: 'broken_reference',
          kind: 'workflow_invalid_next_run',
          subjectName: name,
          actionTarget: { kind: 'workflow', pipelineId: pipe.pipelineId },
          detectedAt: now
        })
      }
    }
  }

  // Merge paused-employee impact into ONE reminder per paused employee (never one per task).
  for (const bucket of pausedBuckets.values()) {
    const autoList = [...bucket.autoIds].sort()
    const wfList = [...bucket.workflowIds].sort()
    const affectedCount = autoList.length + wfList.length
    if (affectedCount === 0) {
      continue
    }
    addFinding({
      id: `ref:paused_employee:${bucket.bot.id}:work`,
      fingerprint: restartCheckFingerprint([
        'paused_employee_blocks_work',
        bucket.bot.id,
        ...autoList,
        ...wfList
      ]),
      category: 'broken_reference',
      kind: 'paused_employee_blocks_work',
      subjectName: sanitizeRestartCheckText(bucket.bot.name, 60) || bucket.bot.id,
      affectedCount,
      actionTarget: { kind: 'org_employee', botId: bucket.bot.id },
      detectedAt: now
    })
  }

  if (sawUnlistedModel) {
    uncheckedParts.push({ source: 'model_routing', reason: 'unverified' })
  }
  return { findings, uncheckedParts }
}
