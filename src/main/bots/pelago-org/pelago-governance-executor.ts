// Executes owner-approved Pelago governance proposals and performs 1-click audit rollbacks.
import { join } from 'node:path'
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoBotOrg } from '../../../shared/ztc-bots/pelago-org-schema'
import { findChiefBot, normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { validateBotOrgAssignment } from '../../../shared/ztc-bots/pelago-org-tree-validation'
import type { ZtcSharedBotDefaults } from '../../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { dropUnreadBotRequests } from '../../runtime/rpc/methods/orchestration/messaging/bot-request-outcome'
import { BotLaunchSchema } from '../../../shared/bots/bot-launch'
import { BOT_AGENTS, type BotAgent } from '../../../shared/bots/bot-record-schemas'
import { isManagedModelFabricAgent } from '../../../shared/model-fabric/model-fabric-harness-capabilities'
import { ModelFabricSelectionSchema } from '../../../shared/model-fabric/model-fabric-schemas'
import { ztcBotSharedSkillsEnabled } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { botHomeFolder, localBotHomeFilesystem } from '../bot-home'
import { linkBotOwnSkills } from '../bot-own-skills'
import { syncBotActiveSessionsAfterModelUpdate } from '../pelago-bot-provider-switch'
import {
  readZtcSharedDefaults,
  syncZtcSharedSkillsForBot,
  writeZtcSharedDefaults
} from '../ztc-shared/ztc-shared-defaults-and-skills'
import { readZtcSharedSnapshot, writeZtcSharedSoul } from '../ztc-shared/ztc-shared-bot-store'
import { syncAffectedPelagoDepartmentChannels } from './pelago-department-channel-sync'
import { buildBotOrgRecord } from './pelago-department-mutations'
import { applyApprovedDepartmentProposal } from './pelago-department-rollback'
import { applyApprovedPipelineProposal } from '../pelago-pipelines/pelago-pipeline-governance-apply'
export { rollbackPelagoAuditRecord } from './pelago-governance-rollback'

function parsePayload(raw: string | null): Record<string, unknown> {
  if (!raw) {
    throw new InvalidArgumentError('Proposal payload is empty.')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new InvalidArgumentError('Proposal payload contains invalid JSON.')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new InvalidArgumentError('Proposal payload must be a JSON object.')
  }
  return parsed as Record<string, unknown>
}

/** Applies an owner-approved governance proposal and records its audit entry for rollback. */
export async function applyApprovedPelagoProposal(
  runtime: OrcaRuntimeService,
  proposal: PelagoGovernanceProposalRecord
): Promise<PelagoGovernanceAuditRecord> {
  const payload = parsePayload(proposal.payloadJson)
  let beforeJson: string | null = null
  let afterJson: string | null = null
  let auditTargetId = proposal.targetId

  switch (proposal.action) {
    case 'shared_soul.set': {
      const before = await readZtcSharedSnapshot()
      beforeJson = JSON.stringify({ text: before.soul })
      const text = typeof payload.text === 'string' ? payload.text : ''
      await writeZtcSharedSoul(text)
      afterJson = JSON.stringify({ text })
      break
    }
    case 'shared_defaults.set': {
      const before = await readZtcSharedDefaults()
      beforeJson = JSON.stringify({ defaults: before })
      const next = (payload.defaults ?? {}) as ZtcSharedBotDefaults
      const saved = await writeZtcSharedDefaults({ ...before, ...next })
      afterJson = JSON.stringify({ defaults: saved })
      break
    }
    case 'event_rule.upsert': {
      const id = typeof payload.id === 'string' ? payload.id : undefined
      const prev = id ? (await runtime.ztcEvents.engine.listRules()).find((r) => r.id === id) : null
      beforeJson = JSON.stringify({ rule: prev ?? null })
      const saved = await runtime.ztcEvents.engine.upsertRule(
        payload as Parameters<typeof runtime.ztcEvents.engine.upsertRule>[0]
      )
      auditTargetId = saved.id
      afterJson = JSON.stringify({ rule: saved })
      break
    }
    case 'event_rule.toggle': {
      const id = String(payload.id ?? proposal.targetId)
      const prev = (await runtime.ztcEvents.engine.listRules()).find((r) => r.id === id) ?? null
      beforeJson = JSON.stringify({ rule: prev })
      const saved = await runtime.ztcEvents.engine.toggleRule(
        id,
        Boolean(payload.enabled),
        payload.resetCircuitBreaker !== false
      )
      afterJson = JSON.stringify({ rule: saved })
      break
    }
    case 'event_rule.delete': {
      const id = String(payload.id ?? proposal.targetId)
      const prev = (await runtime.ztcEvents.engine.listRules()).find((r) => r.id === id) ?? null
      beforeJson = JSON.stringify({ rule: prev })
      await runtime.ztcEvents.engine.deleteRule(id)
      afterJson = JSON.stringify({ removed: true })
      break
    }
    case 'bot.org.assign': {
      const botId = String(payload.botId ?? proposal.targetId)
      const bots = runtime.bots.list()
      const prev = bots.find((entry) => entry.id === botId)
      if (!prev) {
        throw new InvalidArgumentError(`Bot not found: ${botId}`)
      }
      const rawOrg = (payload.org as PelagoBotOrg | null | undefined) ?? null
      const nextOrg: PelagoBotOrg | null = rawOrg
        ? {
            ...rawOrg,
            managerBotId: rawOrg.role === 'chief' ? null : (rawOrg.managerBotId ?? null)
          }
        : null
      const departments = await runtime.pelagoOrg.listDepartments()
      if (nextOrg?.departmentId) {
        const dept = departments.find((entry) => entry.deptId === nextOrg.departmentId)
        if (!dept) {
          throw new InvalidArgumentError(`Department no longer exists: ${nextOrg.departmentId}`)
        }
        nextOrg.department = dept.name
      }
      const check = validateBotOrgAssignment(bots, botId, nextOrg, departments)
      if (!check.ok) {
        throw new InvalidArgumentError(check.message)
      }
      const prevChief =
        nextOrg?.role === 'chief' && payload.demoteExistingChief !== false
          ? findChiefBot(bots)
          : null
      const saved = await runtime.bots.update(botId, { org: nextOrg })
      let prevChiefSnap: { botId: string; org: PelagoBotOrg | null } | null = null
      if (prevChief && prevChief.id !== botId) {
        prevChiefSnap = { botId: prevChief.id, org: prevChief.org ?? null }
        await runtime.bots.update(prevChief.id, {
          org: buildBotOrgRecord(normalizeBotOrg(prevChief), {
            role: 'lead',
            managerBotId: botId
          })
        })
      }
      beforeJson = JSON.stringify({
        org: prev.org ?? null,
        ...(prevChiefSnap ? { prevChief: prevChiefSnap } : {})
      })
      await syncAffectedPelagoDepartmentChannels(runtime, [
        prev.org?.departmentId,
        saved.org?.departmentId
      ])
      auditTargetId = saved.id
      afterJson = JSON.stringify({ org: saved.org ?? null })
      break
    }
    case 'bot.configure': {
      const botId = String(payload.botId ?? proposal.targetId)
      const prev = runtime.bots.list().find((entry) => entry.id === botId)
      if (!prev) {
        throw new InvalidArgumentError(`Bot not found: ${botId}`)
      }
      const soulPath = join(botHomeFolder(prev), 'SOUL.md')
      const prevSoul = await localBotHomeFilesystem.readText(soulPath)
      let parsedAgent: BotAgent | undefined
      if (payload.agent !== undefined) {
        if (
          typeof payload.agent !== 'string' ||
          !(BOT_AGENTS as readonly string[]).includes(payload.agent)
        ) {
          throw new InvalidArgumentError(
            `Invalid agent in bot.configure proposal: ${String(payload.agent)}`
          )
        }
        parsedAgent = payload.agent as BotAgent
      }
      const parsedLaunch =
        payload.launch === null
          ? null
          : payload.launch !== undefined
            ? BotLaunchSchema.parse(payload.launch)
            : undefined
      const parsedFabric =
        payload.modelFabric === null
          ? null
          : payload.modelFabric !== undefined
            ? ModelFabricSelectionSchema.parse(payload.modelFabric)
            : parsedAgent !== undefined || parsedLaunch !== undefined
              ? null
              : undefined
      const effectiveAgent = parsedAgent ?? prev.agent
      if (parsedFabric && !isManagedModelFabricAgent(effectiveAgent)) {
        throw new InvalidArgumentError(
          `Agent "${effectiveAgent}" is native-only and cannot use Model Fabric routing.`
        )
      }
      const snapBot = (b: typeof prev, soul: string | null) =>
        JSON.stringify({
          agent: b.agent,
          launch: b.launch ?? null,
          launchByAgent: b.launchByAgent ?? null,
          modelFabric: b.modelFabric ?? null,
          soulText: soul,
          paused: b.paused ?? false,
          inheritSharedSoul: b.inheritSharedSoul,
          inheritSharedMemory: b.inheritSharedMemory,
          inheritSharedSkills: b.inheritSharedSkills
        })
      beforeJson = snapBot(prev, prevSoul)
      const saved = await runtime.bots.update(botId, {
        ...(parsedAgent !== undefined ? { agent: parsedAgent } : {}),
        ...(parsedLaunch !== undefined ? { launch: parsedLaunch } : {}),
        ...(parsedFabric !== undefined ? { modelFabric: parsedFabric } : {}),
        ...(typeof payload.paused === 'boolean' ? { paused: payload.paused } : {}),
        ...(typeof payload.inheritSharedSoul === 'boolean'
          ? { inheritSharedSoul: payload.inheritSharedSoul }
          : {}),
        ...(typeof payload.inheritSharedMemory === 'boolean'
          ? { inheritSharedMemory: payload.inheritSharedMemory }
          : {}),
        ...(typeof payload.inheritSharedSkills === 'boolean'
          ? { inheritSharedSkills: payload.inheritSharedSkills }
          : {})
      })
      if (parsedAgent !== undefined && parsedAgent !== prev.agent) {
        void linkBotOwnSkills(botHomeFolder(saved)).catch(() => {})
      }
      if (
        (parsedAgent !== undefined && parsedAgent !== prev.agent) ||
        typeof payload.inheritSharedSkills === 'boolean'
      ) {
        await syncZtcSharedSkillsForBot(
          botHomeFolder(saved),
          ztcBotSharedSkillsEnabled(saved)
        ).catch(() => {})
      }
      if (parsedAgent !== undefined || parsedLaunch !== undefined || parsedFabric !== undefined) {
        await syncBotActiveSessionsAfterModelUpdate(runtime, saved, {
          routingSource: 'user',
          routingReason: proposal.reason ?? undefined,
          preservePermissionMode: true,
          syncGroups: true,
          ...(prev.modelFabric ? { outgoingModelFabricActive: true } : {}),
          ...(prev.modelFabric || parsedFabric ? { forceRestart: true } : {})
        }).catch(() => undefined)
      }
      if (typeof payload.soulText === 'string') {
        await localBotHomeFilesystem.writeText(soulPath, payload.soulText)
      }
      if (payload.paused === true) {
        await dropUnreadBotRequests(runtime, botId, 'paused')
        await runtime.pelagoOrg.onBotUnavailable(botId, `Subordinate ${prev.name} was paused.`)
        runtime.pelagoPipelines.onBotUnavailable(botId, `Bot ${prev.name} was paused.`)
      }
      afterJson = snapBot(saved, typeof payload.soulText === 'string' ? payload.soulText : prevSoul)
      break
    }
    case 'bot.create': {
      const created = await runtime.bots.create(
        payload as Parameters<typeof runtime.bots.create>[0]
      )
      auditTargetId = created.id
      afterJson = JSON.stringify({ botId: created.id, name: created.name })
      break
    }
    case 'department.assign':
    case 'department.delete':
    case 'department.memory.set':
    case 'department.upsert':
    case 'group_meta.set': {
      const applied = await applyApprovedDepartmentProposal(
        runtime,
        proposal.action,
        proposal.targetId,
        payload
      )
      beforeJson = applied.beforeJson
      afterJson = applied.afterJson
      auditTargetId = applied.auditTargetId
      break
    }
    case 'pipeline.upsert':
    case 'pipeline.toggle':
    case 'pipeline.delete':
    case 'pipeline.gate_approval': {
      const applied = await applyApprovedPipelineProposal(
        runtime,
        proposal.action,
        proposal.targetId,
        payload,
        proposal.decisionNote
      )
      beforeJson = applied.beforeJson
      afterJson = applied.afterJson
      auditTargetId = applied.auditTargetId
      break
    }
    case 'shared_memory.edit':
    case 'shared_memory.undo':
      throw new InvalidArgumentError(`Cannot execute proposal action: ${proposal.action}`)
  }

  return runtime.pelagoOrg.recordAudit({
    actorKind: 'bot',
    actorBotId: proposal.actorBotId,
    actorBotName: proposal.actorBotName,
    authorizedByBotId: proposal.authorizedByBotId,
    delegationId: proposal.delegationId,
    action: proposal.action,
    targetId: auditTargetId,
    summary: `[Approved ${proposal.proposalId}] ${proposal.summary}`,
    reason: proposal.reason,
    beforeJson,
    afterJson
  })
}
