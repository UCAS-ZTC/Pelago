// 1-click audit rollback executor for Pelago bot governance mutations.
import { join } from 'node:path'
import type {
  PelagoGovernanceAuditRecord,
  PelagoRollbackDetail
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoBotOrg } from '../../../shared/ztc-bots/pelago-org-schema'
import type { ZtcSharedBotDefaults } from '../../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { BotLaunchSchema, type BotLaunch } from '../../../shared/bots/bot-launch'
import { BOT_AGENTS, type BotAgent } from '../../../shared/bots/bot-record-schemas'
import { modelFabricSelectionsEqual } from '../../../shared/model-fabric/model-fabric-identifiers'
import { ModelFabricSelectionSchema } from '../../../shared/model-fabric/model-fabric-schemas'
import { ztcBotSharedSkillsEnabled } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { dropUnreadBotRequests } from '../../runtime/rpc/methods/orchestration/messaging/bot-request-outcome'
import { deleteBotWithSecurityCleanup } from '../bot-delete-cleanup'
import { botHomeFolder, localBotHomeFilesystem } from '../bot-home'
import { linkBotOwnSkills } from '../bot-own-skills'
import { releaseHeldBotMail } from '../bot-paused-mail'
import { syncBotActiveSessionsAfterModelUpdate } from '../pelago-bot-provider-switch'
import {
  syncZtcSharedSkillsForBot,
  writeZtcSharedDefaults
} from '../ztc-shared/ztc-shared-defaults-and-skills'
import { writeZtcSharedSoul } from '../ztc-shared/ztc-shared-bot-store'
import { syncAffectedPelagoDepartmentChannels } from './pelago-department-channel-sync'
import { rollbackDepartmentAudit } from './pelago-department-rollback'
import { rollbackSharedMemoryAudit } from './pelago-shared-memory-rollback'
import { rollbackGitCommitAudit } from './pelago-exec-git-rollback'
import { restoreFileFromAuditSnapshot } from './pelago-exec-snapshot-store'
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

/** Reverts a previous audited governance mutation using its captured `beforeJson` snapshot. */
export async function rollbackPelagoAuditRecordWithDetail(
  runtime: OrcaRuntimeService,
  audit: PelagoGovernanceAuditRecord
): Promise<{ audit: PelagoGovernanceAuditRecord; rollbackDetail: PelagoRollbackDetail }> {
  if (audit.rolledBackAt !== null || inFlightRollbacks.has(audit.auditId)) {
    throw new InvalidArgumentError(`Audit entry ${audit.auditId} was already rolled back.`)
  }
  inFlightRollbacks.add(audit.auditId)
  try {
    const before = parseSnapshot(audit.beforeJson)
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
        break
      }
      case 'shared_defaults.set': {
        if (!before.defaults || typeof before.defaults !== 'object') {
          throw new InvalidArgumentError(
            'No previous shared defaults snapshot available to roll back.'
          )
        }
        await writeZtcSharedDefaults(before.defaults as ZtcSharedBotDefaults)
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
        // Restore previous chief FIRST (managerBotId: null) so restoring target underneath it does not cycle.
        const prevChief = before.prevChief as
          | { botId?: string; org?: PelagoBotOrg | null }
          | undefined
        if (prevChief?.botId && runtime.bots.list().some((b) => b.id === prevChief.botId)) {
          await runtime.bots.update(prevChief.botId, { org: prevChief.org ?? null })
        }
        const prevOrg = (before.org ?? null) as PelagoBotOrg | null
        await runtime.bots.update(audit.targetId, { org: prevOrg })
        await syncAffectedPelagoDepartmentChannels(runtime, [
          target.org?.departmentId,
          prevOrg?.departmentId
        ])
        break
      }
      case 'bot.configure': {
        const target = runtime.bots.list().find((entry) => entry.id === audit.targetId)
        if (!target) {
          throw new InvalidArgumentError(`Target bot no longer exists: ${audit.targetId}`)
        }
        const prevAgent =
          typeof before.agent === 'string' &&
          (BOT_AGENTS as readonly string[]).includes(before.agent)
            ? (before.agent as BotAgent)
            : undefined
        const parsedPrevLaunch =
          before.launch === null
            ? null
            : before.launch !== undefined
              ? BotLaunchSchema.safeParse(before.launch)
              : undefined
        const prevLaunch =
          parsedPrevLaunch === null
            ? null
            : parsedPrevLaunch?.success
              ? parsedPrevLaunch.data
              : undefined
        const launchByAgentPatch: Partial<Record<BotAgent, BotLaunch | null>> | undefined =
          before.launchByAgent !== undefined
            ? (() => {
                const patch: Partial<Record<BotAgent, BotLaunch | null>> = {}
                for (const key of Object.keys(target.launchByAgent ?? {})) {
                  patch[key as BotAgent] = null
                }
                if (before.launchByAgent && typeof before.launchByAgent === 'object') {
                  for (const [k, v] of Object.entries(
                    before.launchByAgent as Record<string, unknown>
                  )) {
                    if ((BOT_AGENTS as readonly string[]).includes(k)) {
                      const parsed = BotLaunchSchema.safeParse(v)
                      if (parsed.success) {
                        patch[k as BotAgent] = parsed.data
                      }
                    }
                  }
                }
                return patch
              })()
            : undefined
        const parsedPrevFabric =
          before.modelFabric === null
            ? null
            : before.modelFabric !== undefined
              ? ModelFabricSelectionSchema.safeParse(before.modelFabric)
              : undefined
        const prevFabric =
          parsedPrevFabric === null
            ? null
            : parsedPrevFabric?.success
              ? parsedPrevFabric.data
              : undefined
        const after = parseSnapshot(audit.afterJson)
        const prevInheritFlag = (
          key: 'inheritSharedSoul' | 'inheritSharedMemory' | 'inheritSharedSkills'
        ): boolean | undefined =>
          typeof before[key] === 'boolean' ? before[key] : after[key] === false ? true : undefined
        const prevInheritSharedSoul = prevInheritFlag('inheritSharedSoul')
        const prevInheritSharedMemory = prevInheritFlag('inheritSharedMemory')
        const prevInheritSharedSkills = prevInheritFlag('inheritSharedSkills')
        const restored = await runtime.bots.update(audit.targetId, {
          ...(prevAgent !== undefined ? { agent: prevAgent } : {}),
          ...(prevLaunch !== undefined ? { launch: prevLaunch } : {}),
          ...(prevFabric !== undefined ? { modelFabric: prevFabric } : {}),
          ...(launchByAgentPatch !== undefined ? { launchByAgent: launchByAgentPatch } : {}),
          ...(typeof before.paused === 'boolean' ? { paused: before.paused } : {}),
          ...(prevInheritSharedSoul !== undefined
            ? { inheritSharedSoul: prevInheritSharedSoul }
            : {}),
          ...(prevInheritSharedMemory !== undefined
            ? { inheritSharedMemory: prevInheritSharedMemory }
            : {}),
          ...(prevInheritSharedSkills !== undefined
            ? { inheritSharedSkills: prevInheritSharedSkills }
            : {})
        })
        if (prevAgent !== undefined && prevAgent !== target.agent) {
          void linkBotOwnSkills(botHomeFolder(restored)).catch(() => {})
        }
        if (
          (prevAgent !== undefined && prevAgent !== target.agent) ||
          prevInheritSharedSkills !== undefined
        ) {
          await syncZtcSharedSkillsForBot(
            botHomeFolder(restored),
            ztcBotSharedSkillsEnabled(restored)
          ).catch(() => {})
        }
        if (before.paused === true && !target.paused) {
          await dropUnreadBotRequests(runtime, restored.id, 'paused')
          await runtime.pelagoOrg.onBotUnavailable(restored.id, `${restored.name} was paused.`)
          runtime.pelagoPipelines?.onBotUnavailable?.(restored.id, `${restored.name} was paused.`)
        } else if (before.paused === false && target.paused && !restored.paused) {
          releaseHeldBotMail(runtime, restored)
        }
        const modelOrFabricChanged =
          restored.agent !== target.agent ||
          JSON.stringify(restored.launch ?? null) !== JSON.stringify(target.launch ?? null) ||
          !modelFabricSelectionsEqual(restored.modelFabric, target.modelFabric)
        if (modelOrFabricChanged) {
          const fabricChanged = !modelFabricSelectionsEqual(
            restored.modelFabric,
            target.modelFabric
          )
          await syncBotActiveSessionsAfterModelUpdate(runtime, restored, {
            routingSource: 'user',
            routingReason: `Rollback audit ${audit.auditId}`,
            preservePermissionMode: true,
            syncGroups: true,
            ...(target.modelFabric ? { outgoingModelFabricActive: true } : {}),
            ...(fabricChanged ? { forceRestart: true } : {})
          }).catch(() => undefined)
        }
        if (typeof before.soulText === 'string') {
          await localBotHomeFilesystem.writeText(
            join(botHomeFolder(target), 'SOUL.md'),
            before.soulText
          )
        }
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
        await rollbackDepartmentAudit(runtime, audit, before)
        break
      case 'pipeline.upsert':
      case 'pipeline.toggle':
      case 'pipeline.delete':
      case 'pipeline.gate_approval':
        await rollbackPipelineAudit(runtime, audit, before)
        break
      case 'shared_memory.edit':
      case 'shared_memory.undo':
        await rollbackSharedMemoryAudit(runtime, audit, before)
        break
      case 'exec.file_write':
      case 'exec.file_delete': {
        const after = parseSnapshot(audit.afterJson)
        rollbackDetail = await restoreFileFromAuditSnapshot(
          runtime,
          before,
          after,
          audit.actorBotId
        )
        break
      }
      case 'exec.git_commit': {
        const after = parseSnapshot(audit.afterJson)
        rollbackDetail = await rollbackGitCommitAudit(runtime, before, after)
        break
      }
      case 'exec.shell':
      case 'exec.mcp_tool':
        throw new InvalidArgumentError(
          'External terminal commands and MCP tool actions are irreversible and cannot be automatically rolled back.'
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
