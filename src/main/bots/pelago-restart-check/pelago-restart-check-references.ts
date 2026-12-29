// Pure broken-reference checks across event rules, automations, scheduled tasks, workflows, departments, and org lines.
// Every source is nullable: when a source failed to load (null), all checks that rely on it are skipped cleanly.
import { createHash } from 'node:crypto'
import type { Automation } from '../../../shared/automations/automation-definition'
import { hasAutomationSchedule } from '../../../shared/automation-event-triggers'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { findChiefBot } from '../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoRestartCheckFinding } from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import {
  checkBotOrDepartmentSelector,
  collectWorkflowReferenceFindings,
  type AddReferenceFindingFn,
  type RestartCheckBotIndex
} from './pelago-restart-check-workflow-refs'

export type RestartCheckReferenceInput = {
  bots: readonly Bot[] | null
  departments: readonly PelagoDepartmentRecord[] | null
  eventRules: readonly ZtcEventRule[] | null
  automations: readonly Automation[] | null
  pipelines: readonly PelagoPipelineDefinition[] | null
  now: number
}

function fingerprintOf(parts: readonly (string | number | null | undefined)[]): string {
  return createHash('sha256')
    .update(parts.map((part) => String(part ?? '')).join('\0'))
    .digest('hex')
    .slice(0, 16)
}

function makeBotIndex(bots: readonly Bot[]): RestartCheckBotIndex {
  const byId = new Set(bots.map((b) => b.id))
  const byName = new Set(bots.map((b) => b.name.trim().toLowerCase()))
  const hasChief = findChiefBot(bots) !== null
  return {
    hasConcreteBot(target: string): boolean {
      const trimmed = target.trim()
      return Boolean(trimmed) && (byId.has(trimmed) || byName.has(trimmed.toLowerCase()))
    },
    hasChief
  }
}

export function collectBrokenReferenceFindings(
  input: RestartCheckReferenceInput
): PelagoRestartCheckFinding[] {
  const { bots, departments, eventRules, automations, pipelines, now } = input
  const botIndex = bots !== null ? makeBotIndex(bots) : null
  const botIds = bots !== null ? new Set(bots.map((b) => b.id)) : null
  const deptIds = departments !== null ? new Set(departments.map((d) => d.deptId)) : null
  const pipelineIds = pipelines !== null ? new Set(pipelines.map((p) => p.pipelineId)) : null
  const automationIds = automations !== null ? new Set(automations.map((a) => a.id)) : null
  const seenIds = new Set<string>()
  const findings: PelagoRestartCheckFinding[] = []

  const addFinding: AddReferenceFindingFn = (item) => {
    if (seenIds.has(item.id)) {
      return
    }
    seenIds.add(item.id)
    findings.push({
      id: item.id,
      fingerprint: fingerprintOf([item.kind, ...item.fingerprintParts]),
      category: 'broken_reference',
      kind: item.kind,
      subjectName: item.subjectName,
      ...(item.stepName ? { stepName: item.stepName } : {}),
      actionTarget: item.actionTarget,
      technicalDetail: item.technicalDetail,
      detectedAt: now
    })
  }

  for (const rule of eventRules ?? []) {
    if (!rule.enabled) {
      continue
    }
    for (const route of rule.routes) {
      const { action } = route
      if (action.kind === 'wake_bot') {
        const res = checkBotOrDepartmentSelector(action.botId, botIndex, departments)
        if (!res.ok) {
          addFinding({
            id: `ref:event_rule:${rule.id}:route:${route.id}:${res.missingKind}`,
            kind:
              res.missingKind === 'department'
                ? 'event_rule_missing_department'
                : 'event_rule_missing_employee',
            subjectName: rule.name,
            actionTarget: { kind: 'event_rule', ruleId: rule.id },
            technicalDetail: `rule=${rule.id} route=${route.id} ${res.detail}`,
            fingerprintParts: [rule.id, route.id, action.botId]
          })
        }
      } else if (
        action.kind === 'run_pipeline' &&
        pipelineIds !== null &&
        !pipelineIds.has(action.pipelineId)
      ) {
        addFinding({
          id: `ref:event_rule:${rule.id}:route:${route.id}:workflow`,
          kind: 'event_rule_missing_workflow',
          subjectName: rule.name,
          actionTarget: { kind: 'event_rule', ruleId: rule.id },
          technicalDetail: `rule=${rule.id} route=${route.id} pipeline=${action.pipelineId}`,
          fingerprintParts: [rule.id, route.id, action.pipelineId]
        })
      } else if (
        action.kind === 'run_automation' &&
        automationIds !== null &&
        !automationIds.has(action.automationId)
      ) {
        addFinding({
          id: `ref:event_rule:${rule.id}:route:${route.id}:automation`,
          kind: 'event_rule_missing_automation',
          subjectName: rule.name,
          actionTarget: { kind: 'event_rule', ruleId: rule.id },
          technicalDetail: `rule=${rule.id} route=${route.id} automation=${action.automationId}`,
          fingerprintParts: [rule.id, route.id, action.automationId]
        })
      } else if (
        (action.kind === 'upsert_card' || action.kind === 'patch_card') &&
        !action.shared &&
        action.ownerBotId &&
        action.ownerBotId !== 'shared' &&
        botIndex !== null &&
        !botIndex.hasConcreteBot(action.ownerBotId)
      ) {
        addFinding({
          id: `ref:event_rule:${rule.id}:route:${route.id}:card_owner`,
          kind: 'event_rule_missing_employee',
          subjectName: rule.name,
          actionTarget: { kind: 'event_rule', ruleId: rule.id },
          technicalDetail: `rule=${rule.id} route=${route.id} cardOwner=${action.ownerBotId}`,
          fingerprintParts: [rule.id, route.id, action.ownerBotId]
        })
      }
    }
  }

  if (automations !== null && botIds !== null) {
    for (const automation of automations) {
      if (!automation.enabled || !automation.bot?.botId || botIds.has(automation.bot.botId)) {
        continue
      }
      const scheduled = hasAutomationSchedule(automation)
      addFinding({
        id: `ref:automation:${automation.id}:bot`,
        kind: scheduled ? 'scheduled_task_missing_employee' : 'automation_missing_employee',
        subjectName: automation.name,
        actionTarget: { kind: 'automation', automationId: automation.id },
        technicalDetail: `automation=${automation.id} bot=${automation.bot.botId}`,
        fingerprintParts: [automation.id, scheduled ? 'sched' : 'auto', automation.bot.botId]
      })
    }
  }

  collectWorkflowReferenceFindings({
    pipelines,
    departments,
    botIndex,
    deptIds,
    pipelineIds,
    addFinding
  })

  if (departments !== null && deptIds !== null) {
    for (const dept of departments) {
      if (dept.headBotId && botIds !== null && !botIds.has(dept.headBotId)) {
        addFinding({
          id: `ref:department:${dept.deptId}:head`,
          kind: 'department_missing_head',
          subjectName: dept.name,
          actionTarget: { kind: 'org_department', deptId: dept.deptId },
          technicalDetail: `department=${dept.deptId} head=${dept.headBotId}`,
          fingerprintParts: [dept.deptId, 'head', dept.headBotId]
        })
      }
      if (dept.parentDeptId && (dept.parentDeptId === dept.deptId || !deptIds.has(dept.parentDeptId))) {
        addFinding({
          id: `ref:department:${dept.deptId}:parent`,
          kind: 'department_missing_parent',
          subjectName: dept.name,
          actionTarget: { kind: 'org_department', deptId: dept.deptId },
          technicalDetail: `department=${dept.deptId} parent=${dept.parentDeptId}`,
          fingerprintParts: [dept.deptId, 'parent', dept.parentDeptId]
        })
      }
    }
  }

  if (bots !== null && botIds !== null) {
    for (const bot of bots) {
      const managerId = bot.org?.managerBotId?.trim() || null
      if (managerId && (managerId === bot.id || !botIds.has(managerId))) {
        addFinding({
          id: `ref:reporting:${bot.id}:manager`,
          kind: 'reporting_missing_manager',
          subjectName: bot.name,
          actionTarget: { kind: 'org_employee', botId: bot.id },
          technicalDetail: `employee=${bot.id} manager=${managerId}`,
          fingerprintParts: [bot.id, 'manager', managerId]
        })
      }
      const deptId = bot.org?.departmentId?.trim() || null
      if (deptId && deptIds !== null && !deptIds.has(deptId)) {
        addFinding({
          id: `ref:reporting:${bot.id}:department`,
          kind: 'reporting_missing_department',
          subjectName: bot.name,
          actionTarget: { kind: 'org_employee', botId: bot.id },
          technicalDetail: `employee=${bot.id} department=${deptId}`,
          fingerprintParts: [bot.id, 'department', deptId]
        })
      }
    }
  }

  return findings
}
