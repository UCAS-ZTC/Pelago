// Subordinate department & event-rule scoping helpers for Company/Team Overview restart-check filtering.
import type { Automation } from '../../../shared/automations/automation-definition'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'

export function resolveSubordinateDeptIds(
  callerBotId: string,
  allBots: readonly Bot[],
  subordinateIds: ReadonlySet<string>,
  departments: readonly PelagoDepartmentRecord[]
): Set<string> {
  const ownedParents = new Set<string>()
  const subDeptIds = new Set<string>()
  for (const dept of departments) {
    if (dept.headBotId === callerBotId) {
      ownedParents.add(dept.deptId)
    }
    if (dept.headBotId && subordinateIds.has(dept.headBotId)) {
      subDeptIds.add(dept.deptId)
      ownedParents.add(dept.deptId)
    }
  }
  for (const bot of allBots) {
    if (!subordinateIds.has(bot.id)) {
      continue
    }
    const deptId = normalizeBotOrg(bot).departmentId
    if (deptId) {
      subDeptIds.add(deptId)
      ownedParents.add(deptId)
    }
  }
  // Include child departments nested under a department headed by the caller or a subordinate.
  let grew = true
  while (grew) {
    grew = false
    for (const dept of departments) {
      if (dept.parentDeptId && ownedParents.has(dept.parentDeptId) && !subDeptIds.has(dept.deptId)) {
        subDeptIds.add(dept.deptId)
        ownedParents.add(dept.deptId)
        grew = true
      }
    }
  }
  return subDeptIds
}

export function eventRuleInSubordinateScope(
  rule: ZtcEventRule,
  ctx: {
    allBots: readonly Bot[]
    departments: readonly PelagoDepartmentRecord[]
    subordinateIds: ReadonlySet<string>
    subordinateDeptIds: ReadonlySet<string>
    subordinateDeptNames: ReadonlySet<string>
    pipelinesById: ReadonlyMap<string, PelagoPipelineDefinition>
    automationsById: ReadonlyMap<string, Automation>
  }
): boolean {
  const liveByName = new Map(ctx.allBots.map((b) => [b.name.trim().toLowerCase(), b.id]))
  const liveIds = new Set(ctx.allBots.map((b) => b.id))
  const liveDeptById = new Set(ctx.departments.map((d) => d.deptId))
  const liveDeptByName = new Map(ctx.departments.map((d) => [d.name.trim().toLowerCase(), d.deptId]))
  let touchesSubordinate = false
  for (const route of rule.routes) {
    const { action } = route
    if (action.kind === 'wake_bot') {
      const raw = action.botId.trim()
      const lower = raw.toLowerCase()
      if (lower.startsWith('dept:')) {
        const sel = raw.slice(5).trim()
        const resolvedDeptId = liveDeptById.has(sel) ? sel : liveDeptByName.get(sel.toLowerCase())
        if (ctx.subordinateDeptIds.has(sel) || ctx.subordinateDeptNames.has(sel)) {
          touchesSubordinate = true
        } else if (resolvedDeptId && !ctx.subordinateDeptIds.has(resolvedDeptId)) {
          return false
        }
        continue
      }
      if (lower === '$chief') {
        return false
      }
      const resolved = liveIds.has(raw) ? raw : liveByName.get(lower)
      if (resolved) {
        if (ctx.subordinateIds.has(resolved)) {
          touchesSubordinate = true
        } else {
          return false
        }
      }
    } else if (action.kind === 'run_pipeline') {
      const ownerId = ctx.pipelinesById.get(action.pipelineId)?.ownerBotId
      if (ownerId) {
        if (ctx.subordinateIds.has(ownerId)) {
          touchesSubordinate = true
        } else {
          return false
        }
      }
    } else if (action.kind === 'run_automation') {
      const botId = ctx.automationsById.get(action.automationId)?.bot?.botId
      if (botId) {
        if (ctx.subordinateIds.has(botId)) {
          touchesSubordinate = true
        } else {
          return false
        }
      }
    } else if (action.kind === 'upsert_card' || action.kind === 'patch_card') {
      if (action.shared) {
        return false
      }
      if (action.ownerBotId && liveIds.has(action.ownerBotId)) {
        if (ctx.subordinateIds.has(action.ownerBotId)) {
          touchesSubordinate = true
        } else {
          return false
        }
      }
    }
  }
  return touchesSubordinate
}
