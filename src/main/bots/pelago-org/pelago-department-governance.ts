// Pre-validated execution helpers for Pelago Department upsert, delete, and member assignment.
import type {
  PelagoDepartmentRecord,
  PelagoDepartmentUpsertInput
} from '../../../shared/ztc-bots/pelago-department-schema'
import { validateDepartmentUpsert } from '../../../shared/ztc-bots/pelago-department-tree'
import type { PelagoBotOrg } from '../../../shared/ztc-bots/pelago-org-schema'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { validateEffectiveOrgGraph } from '../../../shared/ztc-bots/pelago-org-tree-validation'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { runtimeBotGroups } from '../bot-group-runtime'
import {
  syncAffectedPelagoDepartmentChannels,
  syncPelagoDepartmentChannel
} from './pelago-department-channel-sync'
import { buildBotOrgRecord, type BotOrgSnap } from './pelago-department-mutations'

export async function applyDepartmentUpsert(
  runtime: OrcaRuntimeService,
  input: PelagoDepartmentUpsertInput
): Promise<{
  department: PelagoDepartmentRecord
  before: Record<string, unknown>
  after: Record<string, unknown>
  channelSync: Awaited<ReturnType<typeof syncPelagoDepartmentChannel>>
  skipped?: boolean
}> {
  const bots = runtime.bots.list()
  const botById = new Map(bots.map((entry) => [entry.id, entry]))
  const allDepts = await runtime.pelagoOrg.listDepartments()
  const existing = input.deptId ? (allDepts.find((d) => d.deptId === input.deptId) ?? null) : null
  if (input.ifCharterEquals !== undefined) {
    if (existing === null) {
      throw new InvalidArgumentError(
        `Department no longer exists for conditional charter update: ${input.deptId ?? ''}`
      )
    }
    if ((existing.charter?.trim() || null) !== (input.ifCharterEquals?.trim() || null)) {
      return {
        department: existing,
        before: { department: existing },
        after: { department: existing, skipped: true },
        channelSync: { status: 'skipped', groupId: existing.linkedGroupId, memberCount: 0 },
        skipped: true
      }
    }
  }
  const effectiveName = input.ifCharterEquals !== undefined && existing ? existing.name : input.name
  const nextParentId =
    input.parentDeptId !== undefined ? input.parentDeptId : (existing?.parentDeptId ?? null)
  const nextHeadId = input.headBotId !== undefined ? input.headBotId : (existing?.headBotId ?? null)
  const nextLinkedGroupId =
    input.linkedGroupId !== undefined ? input.linkedGroupId : (existing?.linkedGroupId ?? null)

  const check = validateDepartmentUpsert(allDepts, bots, {
    deptId: existing?.deptId ?? input.deptId ?? null,
    name: effectiveName,
    parentDeptId: nextParentId,
    headBotId: nextHeadId
  })
  if (!check.ok) {
    throw new InvalidArgumentError(check.message)
  }

  // Validate linkedGroupId existence & uniqueness before writing anything.
  if (nextLinkedGroupId) {
    const owner = allDepts.find(
      (entry) =>
        entry.linkedGroupId === nextLinkedGroupId &&
        entry.deptId !== (existing?.deptId ?? input.deptId)
    )
    if (owner) {
      throw new InvalidArgumentError(
        `Channel ${nextLinkedGroupId} is already linked to department "${owner.name}".`
      )
    }
    if (
      input.linkedGroupId &&
      runtime.bots.enabled() &&
      !runtimeBotGroups(runtime)
        .store.listing()
        .some((group) => group.id === nextLinkedGroupId)
    ) {
      throw new InvalidArgumentError(`Linked channel not found: ${nextLinkedGroupId}`)
    }
  }

  // Validate all memberBotIds before any mutation.
  const desiredMembers = input.memberBotIds !== undefined ? [...new Set(input.memberBotIds)] : null
  if (desiredMembers) {
    for (const botId of desiredMembers) {
      const bot = botById.get(botId)
      if (!bot) {
        throw new InvalidArgumentError(`Bot not found in memberBotIds: ${botId}`)
      }
      if (normalizeBotOrg(bot).role === 'chief') {
        throw new InvalidArgumentError(
          `Cannot assign Chief "${bot.name}" as a regular department member.`
        )
      }
    }
  }

  // Simulate post-upsert departments & bot org patches and verify zero effective cycles / depth <= 5.
  const simDeptId = existing?.deptId ?? input.deptId ?? '__pending_dept__'
  const simDept: PelagoDepartmentRecord = {
    deptId: simDeptId,
    name: effectiveName.trim(),
    kind: input.kind ?? existing?.kind ?? 'department',
    kindLabel: input.kindLabel !== undefined ? input.kindLabel : (existing?.kindLabel ?? null),
    parentDeptId: nextParentId,
    headBotId: nextHeadId,
    linkedGroupId: nextLinkedGroupId,
    autoSyncChannel: input.autoSyncChannel ?? existing?.autoSyncChannel ?? true,
    charter: input.charter !== undefined ? input.charter : (existing?.charter ?? null),
    accentToken: input.accentToken ?? existing?.accentToken ?? 'primary',
    sortOrder: input.sortOrder ?? existing?.sortOrder ?? allDepts.length,
    modelPolicy:
      input.modelPolicy !== undefined ? input.modelPolicy : (existing?.modelPolicy ?? null),
    createdAt: existing?.createdAt ?? 0,
    updatedAt: 0
  }
  const simDepts = existing
    ? allDepts.map((entry) => (entry.deptId === existing.deptId ? simDept : entry))
    : [...allDepts, simDept]
  const desiredSet = desiredMembers ? new Set(desiredMembers) : null
  const planBotPatch = (
    bot: (typeof bots)[number],
    realDeptId: string,
    allowClearHeadMgr: boolean
  ): PelagoBotOrg | null => {
    const org = normalizeBotOrg(bot)
    let next: PelagoBotOrg | null = null
    if (desiredSet) {
      const wasMember = org.departmentId === realDeptId
      const shouldBeMember = desiredSet.has(bot.id)
      if (wasMember && !shouldBeMember && bot.id !== nextHeadId) {
        next = buildBotOrgRecord(org, { departmentId: null, department: null })
      } else if (!wasMember && shouldBeMember) {
        next = buildBotOrgRecord(org, {
          departmentId: realDeptId,
          department: simDept.name,
          managerBotId: null
        })
      }
    }
    if (!next && existing && existing.name !== simDept.name && org.departmentId === realDeptId) {
      next = buildBotOrgRecord(org, { department: simDept.name })
    }
    if (nextHeadId && bot.id === nextHeadId) {
      const base = normalizeBotOrg({ org: next ?? bot.org })
      const promote = input.promoteHeadToLead !== false && base.role === 'member'
      const needsDept = base.departmentId !== realDeptId && base.role !== 'chief'
      const clearConflictingMgr =
        allowClearHeadMgr &&
        base.managerBotId !== null &&
        base.role !== 'chief' &&
        input.headBotId === bot.id
      if (promote || needsDept || clearConflictingMgr) {
        next = buildBotOrgRecord(base, {
          ...(promote ? { role: 'lead' } : {}),
          ...(needsDept ? { departmentId: realDeptId, department: simDept.name } : {}),
          ...(clearConflictingMgr ? { managerBotId: null } : {})
        })
      }
    }
    return next
  }

  const simulateBots = (allowClearHeadMgr: boolean) =>
    bots.map((bot) => {
      const patch = planBotPatch(bot, simDeptId, allowClearHeadMgr)
      return patch ? { ...bot, org: patch } : bot
    })
  let shouldClearHeadMgr = input.promoteHeadToLead !== false
  let graphCheck = validateEffectiveOrgGraph(simulateBots(shouldClearHeadMgr), simDepts)
  if (!graphCheck.ok && !shouldClearHeadMgr) {
    const retryCheck = validateEffectiveOrgGraph(simulateBots(true), simDepts)
    if (retryCheck.ok) {
      shouldClearHeadMgr = true
      graphCheck = retryCheck
    }
  }
  if (!graphCheck.ok) {
    throw new InvalidArgumentError(graphCheck.message)
  }

  const saved = await runtime.pelagoOrg.upsertDepartment({
    deptId: input.deptId,
    name: effectiveName,
    kind: input.kind,
    kindLabel: input.kindLabel,
    parentDeptId: input.parentDeptId,
    headBotId: input.headBotId,
    linkedGroupId: input.linkedGroupId,
    autoSyncChannel: input.autoSyncChannel,
    charter: input.charter,
    accentToken: input.accentToken,
    sortOrder: input.sortOrder,
    modelPolicy: input.modelPolicy
  })

  const botSnapshots: BotOrgSnap[] = []
  const afterBotSnapshots: BotOrgSnap[] = []
  const touchedDeptIds = new Set<string>([saved.deptId])
  if (existing?.parentDeptId) {
    touchedDeptIds.add(existing.parentDeptId)
  }
  if (saved.parentDeptId) {
    touchedDeptIds.add(saved.parentDeptId)
  }
  try {
    for (const bot of bots) {
      const patch = planBotPatch(bot, saved.deptId, shouldClearHeadMgr)
      if (!patch) {
        continue
      }
      const live = runtime.bots.list().find((entry) => entry.id === bot.id)
      if (!live) {
        continue
      }
      if (live.org?.departmentId) {
        touchedDeptIds.add(live.org.departmentId)
      }
      botSnapshots.push({ botId: live.id, org: live.org ?? null })
      const updated = await runtime.bots.update(live.id, { org: patch })
      afterBotSnapshots.push({ botId: live.id, org: updated?.org ?? patch })
    }
  } catch (error) {
    // Compensate prior writes on failure so no half-applied department remains.
    for (const snap of botSnapshots.toReversed()) {
      await runtime.bots.update(snap.botId, { org: snap.org ?? null }).catch(() => {})
    }
    await (
      existing
        ? runtime.pelagoOrg.upsertDepartment(existing)
        : runtime.pelagoOrg.deleteDepartment(saved.deptId)
    ).catch(() => {})
    throw error
  }

  const channelSync = await syncPelagoDepartmentChannel(runtime, saved).catch((err: unknown) => ({
    status: 'skipped' as const,
    groupId: saved.linkedGroupId,
    memberCount: 0,
    reason: err instanceof Error ? err.message : String(err)
  }))
  touchedDeptIds.delete(saved.deptId)
  if (touchedDeptIds.size > 0) {
    await syncAffectedPelagoDepartmentChannels(runtime, [...touchedDeptIds])
  }
  await import('../../pelago-direct/pelago-direct-mcp-registry')
    .then(({ invalidatePelagoDirectMcpForVaultBindings }) =>
      invalidatePelagoDirectMcpForVaultBindings()
    )
    .catch(() => undefined)
  const latest = (await runtime.pelagoOrg.getDepartment(saved.deptId)) ?? saved
  return {
    department: latest,
    before: { department: existing, botSnapshots },
    after: { department: latest, botSnapshots: afterBotSnapshots, channelSync },
    channelSync
  }
}
