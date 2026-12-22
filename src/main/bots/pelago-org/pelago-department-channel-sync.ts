// Serialized synchronization between an administrative Pelago Department and its linked BotGroup channel.
import {
  stripControlChars,
  type PelagoDepartmentRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import { ancestorDepartmentsOf } from '../../../shared/ztc-bots/pelago-department-tree'
import { listDepartmentSubtreeBotIds } from '../../../shared/ztc-bots/pelago-department-subtree'
import { findChiefBot } from '../../../shared/ztc-bots/pelago-org-tree'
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
  const deptSubtreeIds = listDepartmentSubtreeBotIds(department, allDepartments, bots).slice(
    0,
    MAX_GROUP_MEMBERS
  )
  const deptSubtreeSet = new Set(deptSubtreeIds)
  const aliveBotIdSet = new Set(bots.map((bot) => bot.id))
  const sharedDefaults = await readZtcSharedDefaults().catch(() => null)
  const leaderFirstTriage = sharedDefaults?.chiefGroupTriage !== false
  const rawActiveChief = findChiefBot(bots, { activeOnly: true })
  const activeLocalChief =
    rawActiveChief && (!rawActiveChief.hostId || rawActiveChief.hostId === 'local')
      ? rawActiveChief
      : null
  const anyChief = findChiefBot(bots, { activeOnly: false })
  const preferredHeadId =
    leaderFirstTriage && department.headBotId && deptSubtreeSet.has(department.headBotId)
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
    const prevSyncedSet = new Set(prevMeta?.syncedDeptBotIds ?? [])
    const syncMeta = (persistSyncedDeptBotIds: boolean) =>
      runtime.pelagoOrg.upsertGroupMeta({
        groupId: existing.id,
        kind: 'department',
        customKindLabel: department.kindLabel ? stripControlChars(department.kindLabel) : null,
        leaderBotId: department.headBotId ?? null,
        purpose: department.charter ? department.charter.slice(0, 480) : null,
        ...(persistSyncedDeptBotIds ? { syncedDeptBotIds: deptSubtreeIds } : {})
      })

    // Retry once on optimistic revision conflict from a concurrent group edit.
    for (let attempt = 0; attempt < 2; attempt++) {
      const latest = findExisting()
      if (!latest) {
        break
      }
      const currentLocalIds = latest.members.map((member) => member.botId)
      const preservedInvitedIds: string[] = []
      const seenInvited = new Set<string>()
      for (const botId of currentLocalIds) {
        if (
          !aliveBotIdSet.has(botId) ||
          deptSubtreeSet.has(botId) ||
          prevSyncedSet.has(botId) ||
          seenInvited.has(botId)
        ) {
          continue
        }
        seenInvited.add(botId)
        preservedInvitedIds.push(botId)
      }
      const finalMemberIds = [...deptSubtreeIds, ...preservedInvitedIds].slice(0, MAX_GROUP_MEMBERS)
      const needsRename = latest.name !== safeName
      const canUpdateMembers =
        finalMemberIds.length >= 1 && !sameIdSet(currentLocalIds, finalMemberIds)
      const shouldAlignReplyToHead =
        preferredHeadId !== null &&
        headChanged &&
        (latest.replyMode.kind === 'all' ||
          (latest.replyMode.kind === 'bot' &&
            ((prevMeta?.leaderBotId && latest.replyMode.botId === prevMeta.leaderBotId) ||
              (!prevMeta?.leaderBotId && anyChief && latest.replyMode.botId === anyChief.id)))) &&
        (latest.replyMode.kind !== 'bot' || latest.replyMode.botId !== preferredHeadId)
      if (!needsRename && !canUpdateMembers && !shouldAlignReplyToHead) {
        await syncMeta(finalMemberIds.length >= 1)
        return {
          status: finalMemberIds.length === 0 ? 'pending_members' : 'synced',
          groupId: latest.id,
          memberCount: finalMemberIds.length
        }
      }
      try {
        await groupsRuntime.update({
          groupId: latest.id,
          revision: latest.revision,
          ...(needsRename ? { name: safeName } : {}),
          ...(canUpdateMembers ? { botIds: finalMemberIds } : {}),
          ...(shouldAlignReplyToHead
            ? { replyMode: { kind: 'bot' as const, botId: preferredHeadId } }
            : {})
        })
        await syncMeta(finalMemberIds.length >= 1)
        return { status: 'synced', groupId: latest.id, memberCount: finalMemberIds.length }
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

  if (deptSubtreeIds.length < MIN_AUTO_CREATE_MEMBERS) {
    return {
      status: 'pending_members',
      groupId: null,
      memberCount: deptSubtreeIds.length,
      reason: `Department channel auto-activates once at least ${MIN_AUTO_CREATE_MEMBERS} bots belong to it.`
    }
  }

  const includeChiefInInitial =
    department.parentDeptId === null &&
    activeLocalChief !== null &&
    deptSubtreeIds.length < MAX_GROUP_MEMBERS &&
    !deptSubtreeSet.has(activeLocalChief.id)
  const orderedSubtreeIds =
    preferredHeadId && deptSubtreeSet.has(preferredHeadId)
      ? [preferredHeadId, ...deptSubtreeIds.filter((id) => id !== preferredHeadId)]
      : deptSubtreeIds
  const initialMemberIds = includeChiefInInitial
    ? preferredHeadId
      ? [...orderedSubtreeIds, activeLocalChief.id]
      : [activeLocalChief.id, ...orderedSubtreeIds]
    : orderedSubtreeIds
  const created = await groupsRuntime.create({ name: safeName, botIds: initialMemberIds })
  // Default auto-synced department channels to department head (or Chief on top-level divisions) when leader-first triage is on.
  const desiredReplyMode = preferredHeadId
    ? ({ kind: 'bot', botId: preferredHeadId } as const)
    : leaderFirstTriage && includeChiefInInitial && activeLocalChief
      ? ({ kind: 'bot', botId: activeLocalChief.id } as const)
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
    purpose: department.charter ? department.charter.slice(0, 480) : null,
    syncedDeptBotIds: deptSubtreeIds
  })
  return { status: 'created', groupId: created.id, memberCount: initialMemberIds.length }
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
