// 1-click audit rollback executor for Pelago bot governance mutations.
import { join } from 'node:path'
import type { PelagoGovernanceAuditRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoBotOrg } from '../../../shared/ztc-bots/pelago-org-schema'
import type { ZtcSharedBotDefaults } from '../../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { botHomeFolder, localBotHomeFilesystem } from '../bot-home'
import { writeZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { writeZtcSharedSoul } from '../ztc-shared/ztc-shared-bot-store'
import { syncAffectedPelagoDepartmentChannels } from './pelago-department-channel-sync'
import { isDepartmentGovernanceAction, rollbackDepartmentAudit } from './pelago-department-rollback'

const inFlightRollbacks = new Set<string>()

function parseSnapshot(raw: string | null): Record<string, unknown> {
  if (!raw) {
    return {}
  }
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** Reverts a previous audited governance mutation using its captured `beforeJson` snapshot. */
export async function rollbackPelagoAuditRecord(
  runtime: OrcaRuntimeService,
  audit: PelagoGovernanceAuditRecord
): Promise<PelagoGovernanceAuditRecord> {
  if (audit.rolledBackAt !== null || inFlightRollbacks.has(audit.auditId)) {
    throw new InvalidArgumentError(`Audit entry ${audit.auditId} was already rolled back.`)
  }
  inFlightRollbacks.add(audit.auditId)
  try {
    const before = parseSnapshot(audit.beforeJson)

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
        await runtime.bots.update(audit.targetId, {
          ...(typeof before.paused === 'boolean' ? { paused: before.paused } : {}),
          ...(typeof before.inheritSharedSoul === 'boolean'
            ? { inheritSharedSoul: before.inheritSharedSoul }
            : {}),
          ...(typeof before.inheritSharedMemory === 'boolean'
            ? { inheritSharedMemory: before.inheritSharedMemory }
            : {}),
          ...(typeof before.inheritSharedSkills === 'boolean'
            ? { inheritSharedSkills: before.inheritSharedSkills }
            : {})
        })
        if (typeof before.soulText === 'string') {
          await localBotHomeFilesystem.writeText(
            join(botHomeFolder(target), 'SOUL.md'),
            before.soulText
          )
        }
        break
      }
      case 'bot.create': {
        const created = runtime.bots.list().find((entry) => entry.id === audit.targetId)
        if (created) {
          await runtime.bots.delete({ botId: created.id })
        }
        break
      }
      default:
        if (isDepartmentGovernanceAction(audit.action)) {
          await rollbackDepartmentAudit(runtime, audit, before)
          break
        }
        throw new InvalidArgumentError(`Rollback is not supported for action "${audit.action}".`)
    }

    const marked = await runtime.pelagoOrg.markAuditRolledBack(audit.auditId)
    if (!marked) {
      throw new InvalidArgumentError(`Audit entry ${audit.auditId} was already rolled back.`)
    }
    return marked
  } finally {
    inFlightRollbacks.delete(audit.auditId)
  }
}
