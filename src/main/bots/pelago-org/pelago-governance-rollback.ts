// 1-click audit rollback executor for Pelago bot governance mutations.
import type {
  PelagoGovernanceAuditRecord,
  PelagoRollbackDetail
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoBotOrg } from '../../../shared/ztc-bots/pelago-org-schema'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import type { ZtcSharedBotDefaults } from '../../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import { invalidatePelagoDirectMcpForBot } from '../../pelago-direct/pelago-direct-mcp-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { deleteBotWithSecurityCleanup } from '../bot-delete-cleanup'
import { writeZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { writeZtcSharedSoul } from '../ztc-shared/ztc-shared-bot-store'
import { syncAffectedPelagoDepartmentChannels } from './pelago-department-channel-sync'
import { buildBotOrgRecord } from './pelago-department-mutations'
import { rollbackDepartmentAudit } from './pelago-department-rollback'
import { rollbackBotConfigureAudit } from './pelago-governance-bot-rollback'
import { rollbackSecretRemovedText } from './pelago-governance-refusal-copy'
import { auditSnapshotLostSecrets } from './pelago-shared-hub-governance'
import { rollbackSubordinateStagedWriteAudit } from './pelago-subordinate-staged-write'
import { rollbackSharedMemoryAudit } from './pelago-shared-memory-rollback'
import { rollbackSharedSkillAudit } from './pelago-shared-skill-governance'
import { rollbackGitCommitAudit } from './pelago-exec-git-rollback'
import {
  previewFileAuditRollback,
  restoreFileFromAuditSnapshot,
  type RestoreFileAuditOptions
} from './pelago-exec-snapshot-store'
import { rollbackCompanyTool } from '../pelago-company-tools/pelago-company-tool-rollback'
import { rollbackAutomationLimitsAudit } from '../../runtime/rpc/methods/automations/automation-limit-governance'
import { rollbackPipelineAudit } from '../pelago-pipelines/pelago-pipeline-governance-apply'

const inFlightRollbacks = new Set<string>()

const MAX_SNAPSHOT_JSON_CHARS = 1_000_000

function parseSnapshot(raw: string | null): Record<string, unknown> {
  if (!raw || raw.length > MAX_SNAPSHOT_JSON_CHARS) {
    return {}
  }
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

/** Inspects whether a file audit entry can be rolled back cleanly or has external-modification conflicts. */
export async function previewPelagoAuditRollback(
  runtime: OrcaRuntimeService,
  audit: PelagoGovernanceAuditRecord
) {
  if (audit.rolledBackAt !== null) {
    throw new InvalidArgumentError(`Audit entry ${audit.auditId} was already rolled back.`)
  }
  if (audit.action !== 'exec.file_write' && audit.action !== 'exec.file_delete') {
    return {
      auditId: audit.auditId,
      status: 'clean' as const,
      relativePath: audit.targetId,
      targetOp: 'restore' as const,
      liveExists: false,
      liveSha256: null,
      liveByteLength: 0,
      targetExists: false,
      targetSha256: null,
      targetByteLength: 0
    }
  }
  const before = parseSnapshot(audit.beforeJson)
  const after = parseSnapshot(audit.afterJson)
  return previewFileAuditRollback(runtime, audit.auditId, before, after, audit.actorBotId)
}

/** Reverts a previous audited governance mutation using its captured `beforeJson` snapshot. */
export async function rollbackPelagoAuditRecordWithDetail(
  runtime: OrcaRuntimeService,
  audit: PelagoGovernanceAuditRecord,
  options?: Pick<RestoreFileAuditOptions, 'conflictStrategy' | 'expectedLiveSha256'>
): Promise<{ audit: PelagoGovernanceAuditRecord; rollbackDetail: PelagoRollbackDetail }> {
  if (audit.rolledBackAt !== null || inFlightRollbacks.has(audit.auditId)) {
    throw new InvalidArgumentError(`Audit entry ${audit.auditId} was already rolled back.`)
  }
  inFlightRollbacks.add(audit.auditId)
  try {
    const before = parseSnapshot(audit.beforeJson)
    if (auditSnapshotLostSecrets(audit.action, before, parseSnapshot(audit.afterJson))) {
      throw new InvalidArgumentError(rollbackSecretRemovedText())
    }
    let rollbackDetail: PelagoRollbackDetail = {
      kind: 'config_restored',
      summary: `Rolled back ${audit.action}`
    }

    switch (audit.action) {
      case 'shared_soul.set': {
        if (typeof before.text !== 'string') {
          throw new InvalidArgumentError('No previous shared SOUL snapshot available to roll back.')
        }
        await writeZtcSharedSoul(before.text)
        runtime.notifyBotsChanged?.({ kinds: ['settings'] })
        break
      }
      case 'shared_defaults.set': {
        if (!before.defaults || typeof before.defaults !== 'object') {
          throw new InvalidArgumentError(
            'No previous shared defaults snapshot available to roll back.'
          )
        }
        await writeZtcSharedDefaults(before.defaults as ZtcSharedBotDefaults)
        runtime.pelagoDesktopBriefing?.syncFromDefaults()
        runtime.notifyBotsChanged?.({ kinds: ['settings'] })
        break
      }
      case 'event_rule.upsert':
      case 'event_rule.toggle':
      case 'event_rule.delete': {
        const prevRule = (before.rule ?? null) as ZtcEventRule | null
        if (prevRule) {
          await runtime.ztcEvents.engine.upsertRule({
            id: prevRule.id,
            name: prevRule.name,
            description: prevRule.description,
            enabled: prevRule.enabled,
            eventTypes: prevRule.eventTypes,
            matchMode: prevRule.matchMode,
            maxDepth: prevRule.maxDepth,
            cooldownMs: prevRule.cooldownMs,
            routes: prevRule.routes
          })
        } else {
          const removed = await runtime.ztcEvents.engine.deleteRule(audit.targetId)
          if (!removed) {
            throw new InvalidArgumentError(`Event rule no longer exists: ${audit.targetId}`)
          }
        }
        break
      }
      case 'bot.org.assign': {
        const target = runtime.bots.list().find((entry) => entry.id === audit.targetId)
        if (!target) {
          throw new InvalidArgumentError(`Target bot no longer exists: ${audit.targetId}`)
        }
        if (!('org' in before)) {
          throw new InvalidArgumentError(
            'No previous org assignment snapshot available to roll back.'
          )
        }
        const liveDeptIds =
          typeof runtime.pelagoOrg?.listDepartments === 'function'
            ? new Set((await runtime.pelagoOrg.listDepartments()).map((d) => d.deptId))
            : null
        const sanitizeOrg = (org: PelagoBotOrg | null): PelagoBotOrg | null =>
          org && org.departmentId && liveDeptIds && !liveDeptIds.has(org.departmentId)
            ? buildBotOrgRecord(normalizeBotOrg({ org }), { departmentId: null, department: null })
            : org
        // Restore previous chief FIRST (managerBotId: null) so restoring target underneath it does not cycle.
        const prevChief = before.prevChief as
          | { botId?: string; org?: PelagoBotOrg | null }
          | undefined
        if (prevChief?.botId && runtime.bots.list().some((b) => b.id === prevChief.botId)) {
          await runtime.bots.update(prevChief.botId, { org: sanitizeOrg(prevChief.org ?? null) })
        }
        const prevOrg = sanitizeOrg((before.org ?? null) as PelagoBotOrg | null)
        await runtime.bots.update(audit.targetId, { org: prevOrg })
        await syncAffectedPelagoDepartmentChannels(runtime, [
          target.org?.departmentId,
          prevOrg?.departmentId
        ])
        if (target.org?.departmentId !== prevOrg?.departmentId) {
          await invalidatePelagoDirectMcpForBot(audit.targetId).catch(() => {})
        }
        break
      }
      case 'bot.configure': {
        await rollbackBotConfigureAudit(runtime, audit, before, parseSnapshot(audit.afterJson))
        break
      }
      case 'bot.private_memory.write':
      case 'bot.private_skill.write': {
        await rollbackSubordinateStagedWriteAudit(runtime, audit, before)
        break
      }
      case 'bot.create': {
        const after = parseSnapshot(audit.afterJson)
        const createdBotId = typeof after.botId === 'string' ? after.botId.trim() : ''
        if (!createdBotId) {
          throw new InvalidArgumentError(
            'Cannot roll back bot.create audit entry: missing created botId in afterJson.'
          )
        }
        if (before.existed === true) {
          throw new InvalidArgumentError(
            'Cannot roll back bot.create audit entry: target bot existed before this audit.'
          )
        }
        const liveBots = runtime.bots.list()
        if (
          audit.targetId &&
          audit.targetId !== createdBotId &&
          liveBots.some((entry) => entry.id === audit.targetId)
        ) {
          throw new InvalidArgumentError(
            'Cannot roll back bot.create audit entry: targetId points to a different existing bot.'
          )
        }
        const created = liveBots.find((entry) => entry.id === createdBotId)
        if (created) {
          await deleteBotWithSecurityCleanup(runtime, created.id, { checkUnsavedDrafts: false })
        }
        break
      }
      case 'department.assign':
      case 'department.delete':
      case 'department.memory.set':
      case 'department.upsert':
      case 'group_meta.set':
        await rollbackDepartmentAudit(runtime, audit, before, parseSnapshot(audit.afterJson))
        break
      case 'pipeline.upsert':
      case 'pipeline.toggle':
      case 'pipeline.delete':
      case 'pipeline.gate_approval':
        await rollbackPipelineAudit(runtime, audit, before)
        break
      case 'company_tool.save':
        await rollbackCompanyTool(runtime, before, parseSnapshot(audit.afterJson))
        break
      case 'automation.limits.update':
        await rollbackAutomationLimitsAudit(runtime, audit, before)
        break
      case 'shared_memory.edit':
      case 'shared_memory.undo':
        await rollbackSharedMemoryAudit(runtime, audit, before)
        break
      case 'shared_skill.edit':
        await rollbackSharedSkillAudit(runtime, before, parseSnapshot(audit.afterJson))
        break
      case 'exec.file_write':
      case 'exec.file_delete': {
        const after = parseSnapshot(audit.afterJson)
        rollbackDetail = await restoreFileFromAuditSnapshot(
          runtime,
          before,
          after,
          audit.actorBotId,
          {
            auditId: audit.auditId,
            conflictStrategy: options?.conflictStrategy,
            expectedLiveSha256: options?.expectedLiveSha256
          }
        )
        break
      }
      case 'exec.git_commit': {
        const after = parseSnapshot(audit.afterJson)
        rollbackDetail = await rollbackGitCommitAudit(runtime, before, after)
        break
      }
      case 'im.outbound_file_blocked':
      case 'exec.shell':
      case 'exec.mcp_tool':
      case 'exec.web_access':
      case 'exec.vault_proxy':
      case 'exec.server':
      case 'exec.browser_action':
      case 'exec.a2a_invoke':
        throw new InvalidArgumentError(
          'External terminal commands, MCP tools, outbound web requests, controlled browser interactions, cross-team A2A delegations, security block logs, vault proxy calls and work on servers are irreversible and cannot be automatically rolled back.'
        )
    }

    const marked = await runtime.pelagoOrg.markAuditRolledBack(audit.auditId)
    if (!marked) {
      throw new InvalidArgumentError(`Audit entry ${audit.auditId} was already rolled back.`)
    }
    return { audit: marked, rollbackDetail }
  } finally {
    inFlightRollbacks.delete(audit.auditId)
  }
}

/** Backwards-compatible wrapper returning the updated `PelagoGovernanceAuditRecord`. */
export async function rollbackPelagoAuditRecord(
  runtime: OrcaRuntimeService,
  audit: PelagoGovernanceAuditRecord
): Promise<PelagoGovernanceAuditRecord> {
  const { audit: rolledBack } = await rollbackPelagoAuditRecordWithDetail(runtime, audit)
  return rolledBack
}
