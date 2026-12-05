// Serialized synchronization between an administrative Pelago Department and its linked BotGroup channel.
import {
  stripControlChars,
  type PelagoDepartmentRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import { listDepartmentDirectBotIds } from '../../../shared/ztc-bots/pelago-department-tree'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotGroups } from '../bot-group-runtime'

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
  const memberIds = listDepartmentDirectBotIds(department, bots).slice(0, MAX_GROUP_MEMBERS)
  const groupsRuntime = runtimeBotGroups(runtime)
  const findExisting = () =>
    department.linkedGroupId
      ? (groupsRuntime.store.listing().find((entry) => entry.id === department.linkedGroupId) ??
        null)
      : null
  const existing = findExisting()

  if (existing) {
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
      if (!needsRename && !canUpdateMembers) {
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
          ...(canUpdateMembers ? { botIds: memberIds } : {})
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
  // Switch replyMode to `all` so Pelago's leader-first triage routes unmentioned messages dynamically.
  if (created.replyMode.kind !== 'all') {
    await groupsRuntime
      .update({
        groupId: created.id,
        revision: created.revision,
        replyMode: { kind: 'all' }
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
 * Ensures a department with `autoSyncChannel: true` maintains a live `BotGroup` channel once it has
 * at least 2 direct bots (head + members). Serialized per department to prevent duplicate channels.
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

/** Syncs every auto-synced department touched by a set of department IDs (errors logged, never throws). */
export async function syncAffectedPelagoDepartmentChannels(
  runtime: OrcaRuntimeService,
  deptIds: readonly (string | null | undefined)[]
): Promise<void> {
  for (const deptId of new Set(deptIds.filter((id): id is string => Boolean(id?.trim())))) {
    const dept = await runtime.pelagoOrg.getDepartment(deptId)
    if (!dept || !dept.autoSyncChannel) {
      continue
    }
    await syncPelagoDepartmentChannel(runtime, dept).catch((error: unknown) => {
      console.warn('[pelago-org] department channel auto-sync failed', deptId, error)
    })
  }
}
