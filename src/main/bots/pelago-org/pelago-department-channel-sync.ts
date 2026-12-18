// Serialized synchronization between an administrative Pelago Department and its linked BotGroup channel.
import {
  stripControlChars,
  type PelagoDepartmentRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import {
  ancestorDepartmentsOf,
  listDepartmentDirectBotIds,
  listSubtreeDepartmentIds
} from '../../../shared/ztc-bots/pelago-department-tree'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotGroups } from '../bot-group-runtime'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'

const MAX_GROUP_MEMBERS = 32
const MIN_AUTO_CREATE_MEMBERS = 2
const syncLocks = new Map<string, Promise<unknown>>()

export type DepartmentChannelSyncResult = {
  status: 'synced' | 'created' | 'pending_members' | 'disabled' | 'skipped'
  groupId: string | null
  memberCount: number
  reason?: string
}

function sameIdSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) {
    return false
  }
  const set = new Set(left)
  return right.every((id) => set.has(id))
}

async function withDeptSyncLock<T>(deptId: string, fn: () => Promise<T>): Promise<T> {
  const next = (syncLocks.get(deptId) ?? Promise.resolve()).catch(() => {}).then(fn)
  syncLocks.set(deptId, next)
  try {
    return await next
  } finally {
    if (syncLocks.get(deptId) === next) {
      syncLocks.delete(deptId)
    }
  }
}

function listDepartmentSubtreeBotIds(
  department: PelagoDepartmentRecord,
  allDepartments: readonly PelagoDepartmentRecord[],
  bots: ReturnType<OrcaRuntimeService['bots']['list']>
): string[] {
  const deptById = new Map(allDepartments.map((entry) => [entry.deptId, entry]))
  const subtreeIds = [
    department.deptId,
    ...listSubtreeDepartmentIds(allDepartments, department.deptId)
  ]
  const botIds = new Set<string>()
  for (const id of subtreeIds) {
    const node = id === department.deptId ? department : deptById.get(id)
    if (!node) {
      continue
    }
    for (const botId of listDepartmentDirectBotIds(node, bots)) {
      botIds.add(botId)
    }
  }
  return [...botIds]
}

async function runChannelSyncLocked(
  runtime: OrcaRuntimeService,
  deptId: string,
  fallbackDept: PelagoDepartmentRecord,
  force: boolean
): Promise<DepartmentChannelSyncResult> {
  const department = (await runtime.pelagoOrg.getDepartment(deptId)) ?? fallbackDept
  if (!department.autoSyncChannel && !force) {
    return { status: 'disabled', groupId: department.linkedGroupId, memberCount: 0 }
  }
  if (!runtime.bots.enabled()) {
    return { status: 'skipped', groupId: department.linkedGroupId, memberCount: 0 }
  }

  const safeName = stripControlChars(department.name).slice(0, 48)
  if (!safeName) {
    return {
      status: 'skipped',
      groupId: department.linkedGroupId,
      memberCount: 0,
      reason: 'Department name has no displayable characters.'
    }
  }

  const bots = runtime.bots.list()
  const allDepartments =
    typeof runtime.pelagoOrg.listDepartments === 'function'
      ? await runtime.pelagoOrg.listDepartments().catch(() => [department])
      : [department]
  const memberIds = listDepartmentSubtreeBotIds(department, allDepartments, bots).slice(
    0,
    MAX_GROUP_MEMBERS
  )
  const sharedDefaults = await readZtcSharedDefaults().catch(() => null)
  const leaderFirstTriage = sharedDefaults?.chiefGroupTriage !== false
  const preferredHeadId =
    leaderFirstTriage && department.headBotId && memberIds.includes(department.headBotId)
      ? department.headBotId
      : null
  const groupsRuntime = runtimeBotGroups(runtime)
  const findExisting = () =>
    department.linkedGroupId
      ? (groupsRuntime.store.listing().find((entry) => entry.id === department.linkedGroupId) ??
        null)
      : null
  const existing = findExisting()

  if (existing) {
    const prevMeta = await runtime.pelagoOrg.getGroupMeta(existing.id).catch(() => null)
    const headChanged = (prevMeta?.leaderBotId ?? null) !== (department.headBotId ?? null)
    const syncMeta = () =>
      runtime.pelagoOrg.upsertGroupMeta({
        groupId: existing.id,
        kind: 'department',
        customKindLabel: department.kindLabel ? stripControlChars(department.kindLabel) : null,
        leaderBotId: department.headBotId ?? null,
        purpose: department.charter ? department.charter.slice(0, 480) : null
      })

    // Retry once on optimistic revision conflict from a concurrent group edit.
    for (let attempt = 0; attempt < 2; attempt++) {
      const latest = findExisting()
      if (!latest) {
        break
      }
      const currentLocalIds = latest.members.map((member) => member.botId)
      const needsRename = latest.name !== safeName
      const canUpdateMembers = memberIds.length >= 1 && !sameIdSet(currentLocalIds, memberIds)
      const shouldAlignReplyToHead =
        preferredHeadId !== null &&
        headChanged &&
        (latest.replyMode.kind === 'all' ||
          (latest.replyMode.kind === 'bot' &&
            prevMeta?.leaderBotId &&
            latest.replyMode.botId === prevMeta.leaderBotId)) &&
        (latest.replyMode.kind !== 'bot' || latest.replyMode.botId !== preferredHeadId)
      if (!needsRename && !canUpdateMembers && !shouldAlignReplyToHead) {
        await syncMeta()
        return {
          status: memberIds.length === 0 ? 'pending_members' : 'synced',
          groupId: latest.id,
          memberCount: memberIds.length
        }
      }
      try {
        await groupsRuntime.update({
          groupId: latest.id,
          revision: latest.revision,
          ...(needsRename ? { name: safeName } : {}),
          ...(canUpdateMembers ? { botIds: memberIds } : {}),
          ...(shouldAlignReplyToHead
            ? { replyMode: { kind: 'bot' as const, botId: preferredHeadId } }
            : {})
        })
        await syncMeta()
        return { status: 'synced', groupId: latest.id, memberCount: memberIds.length }
      } catch (error) {
        const msg = error instanceof Error ? error.message : ''
        if (attempt === 0 && /groupChanged|revision/i.test(msg)) {
          continue
        }
        throw error
      }
    }
  }

  if (department.linkedGroupId) {
    await runtime.pelagoOrg.upsertDepartment({
      deptId: department.deptId,
      name: department.name,
      linkedGroupId: null
    })
  }

  if (memberIds.length < MIN_AUTO_CREATE_MEMBERS) {
    return {
      status: 'pending_members',
      groupId: null,
      memberCount: memberIds.length,
      reason: `Department channel auto-activates once at least ${MIN_AUTO_CREATE_MEMBERS} bots belong to it.`
    }
  }

  const created = await groupsRuntime.create({ name: safeName, botIds: memberIds })
  // Default auto-synced department channels to the department head when leader-first triage is on.
  const desiredReplyMode = preferredHeadId
    ? ({ kind: 'bot', botId: preferredHeadId } as const)
    : ({ kind: 'all' } as const)
  const needsReplyModeUpdate =
    desiredReplyMode.kind === 'bot'
      ? created.replyMode.kind !== 'bot' || created.replyMode.botId !== desiredReplyMode.botId
      : created.replyMode.kind !== 'all'
  if (needsReplyModeUpdate) {
    await groupsRuntime
      .update({
        groupId: created.id,
        revision: created.revision,
        replyMode: desiredReplyMode
      })
      .catch(() => {})
  }
  await runtime.pelagoOrg.upsertDepartment({
    deptId: department.deptId,
    name: department.name,
    linkedGroupId: created.id
  })
  await runtime.pelagoOrg.upsertGroupMeta({
    groupId: created.id,
    kind: 'department',
    customKindLabel: department.kindLabel ? stripControlChars(department.kindLabel) : null,
    leaderBotId: department.headBotId ?? null,
    purpose: department.charter ? department.charter.slice(0, 480) : null
  })
  return { status: 'created', groupId: created.id, memberCount: memberIds.length }
}

/**
 * Ensures a department with `autoSyncChannel: true` maintains a live `BotGroup` channel once its
 * subtree has at least 2 bots (head + direct/descendant members). Serialized per department to prevent duplicate channels.
 */
export function syncPelagoDepartmentChannel(
  runtime: OrcaRuntimeService,
  department: PelagoDepartmentRecord,
  options: { force?: boolean } = {}
): Promise<DepartmentChannelSyncResult> {
  return withDeptSyncLock(department.deptId, () =>
    runChannelSyncLocked(runtime, department.deptId, department, options.force === true)
  )
}

/** Syncs every auto-synced department (and its ancestor divisions) touched by a set of department IDs (never throws). */
export async function syncAffectedPelagoDepartmentChannels(
  runtime: OrcaRuntimeService,
  deptIds: readonly (string | null | undefined)[]
): Promise<void> {
  const seedIds = [...new Set(deptIds.filter((id): id is string => Boolean(id?.trim())))]
  if (seedIds.length === 0) {
    return
  }
  const allDepartments =
    typeof runtime.pelagoOrg.listDepartments === 'function'
      ? await runtime.pelagoOrg.listDepartments().catch(() => [])
      : []
  const expanded = new Set<string>(seedIds)
  for (const id of seedIds) {
    for (const ancestor of ancestorDepartmentsOf(allDepartments, id)) {
      expanded.add(ancestor.deptId)
    }
  }
  for (const deptId of expanded) {
    const dept = await runtime.pelagoOrg.getDepartment(deptId)
    if (!dept || !dept.autoSyncChannel) {
      continue
    }
    await syncPelagoDepartmentChannel(runtime, dept).catch((error: unknown) => {
      console.warn('[pelago-org] department channel auto-sync failed', deptId, error)
    })
  }
}
