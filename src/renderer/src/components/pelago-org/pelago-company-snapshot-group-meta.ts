// Zero-secret export & import helpers for `.pelago.json` v2 channel `groupMeta` and employee private `MEMORY.md`.
import type { Bot } from '../../../../shared/bot-types'
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'
import {
  PELAGO_SNAPSHOT_MAX_GROUP_META,
  type PelagoCompanySnapshot,
  type PelagoSnapshotGroupMeta,
  type PelagoSnapshotImportMode
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { isLegacySnapshotRpcError } from './pelago-company-snapshot-patch'
import { readBotMemoryForSnapshot } from './pelago-company-snapshot-skills'
import {
  fetchPelagoOrgState,
  setPelagoGroupMeta,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

const MAX_BOT_MEMORY_IMPORT_FACTS = 200
const MAX_BOT_MEMORY_FACT_CHARS = 2_000

type GroupListEntry = { id: string; name: string }

function normalizeMemoryKey(text: string): string {
  return text
    .replace(/\s*·\s*from:/gi, ' - from:')
    .replace(/\s+/g, ' ')
    .trim()
}

async function listLiveBotGroupsForSnapshot(target: PelagoOrgRpcTarget): Promise<GroupListEntry[]> {
  try {
    const res = await callRuntimeRpc<{ groups?: GroupListEntry[] }>(target, 'bots.groups.list', {})
    return Array.isArray(res?.groups) ? res.groups : []
  } catch {
    return []
  }
}

/** Exports zero-secret `groupMeta` entries annotated with portable groupName, departmentId, and leaderBotName. */
export async function exportSnapshotGroupMetaFromHost(
  target: PelagoOrgRpcTarget,
  groupMeta: readonly PelagoGroupMetaRecord[] | undefined,
  liveDepts: readonly PelagoDepartmentRecord[],
  botNameById: ReadonlyMap<string, string>
): Promise<PelagoSnapshotGroupMeta[] | undefined> {
  if (!groupMeta || groupMeta.length === 0) {
    return undefined
  }
  const liveGroups = await listLiveBotGroupsForSnapshot(target)
  const groupNameById = new Map(liveGroups.map((g) => [g.id, g.name]))
  const deptIdByGroupId = new Map<string, string>()
  for (const dept of liveDepts) {
    if (dept.linkedGroupId) {
      deptIdByGroupId.set(dept.linkedGroupId, dept.deptId)
    }
  }
  const out: PelagoSnapshotGroupMeta[] = []
  for (const meta of groupMeta.slice(0, PELAGO_SNAPSHOT_MAX_GROUP_META)) {
    const rawGroupName = groupNameById.get(meta.groupId)?.trim()
    const groupName = rawGroupName ? sliceAtCodeUnitLimit(rawGroupName, 100) : undefined
    const departmentId = deptIdByGroupId.get(meta.groupId)
    const rawLeaderName = meta.leaderBotId ? botNameById.get(meta.leaderBotId)?.trim() : undefined
    const leaderBotName = rawLeaderName ? sliceAtCodeUnitLimit(rawLeaderName, 48) : undefined
    out.push({
      groupId: meta.groupId,
      ...(groupName ? { groupName } : {}),
      ...(departmentId ? { departmentId } : {}),
      kind: meta.kind,
      ...(meta.customKindLabel !== null ? { customKindLabel: meta.customKindLabel } : {}),
      ...(meta.leaderBotId !== null ? { leaderBotId: meta.leaderBotId } : {}),
      ...(leaderBotName ? { leaderBotName } : {}),
      ...(meta.purpose !== null ? { purpose: meta.purpose } : {})
    })
  }
  return out.length > 0 ? out : undefined
}

function hasCustomGroupMeta(meta: PelagoGroupMetaRecord | undefined): boolean {
  if (!meta) {
    return false
  }
  return Boolean(
    meta.purpose?.trim() ||
      meta.customKindLabel?.trim() ||
      meta.leaderBotId ||
      meta.kind !== 'squad'
  )
}

/** Imports portable `groupMeta` entries onto matching live groups (by id, linked department, or channel name). */
export async function importSnapshotGroupMetaToHost(args: {
  incoming: PelagoCompanySnapshot
  existingGroupMeta: readonly PelagoGroupMetaRecord[] | undefined
  departmentIdMap: ReadonlyMap<string, string>
  botIdMap: ReadonlyMap<string, string>
  liveBots: readonly Bot[]
  mode: PelagoSnapshotImportMode
  target: PelagoOrgRpcTarget
}): Promise<number> {
  const entries = args.incoming.groupMeta ?? []
  if (entries.length === 0) {
    return 0
  }
  const [liveGroups, postOrg] = await Promise.all([
    listLiveBotGroupsForSnapshot(args.target),
    fetchPelagoOrgState(args.target).catch(() => null)
  ])
  const liveGroupById = new Map(liveGroups.map((g) => [g.id, g]))
  const liveGroupByLowerName = new Map(liveGroups.map((g) => [g.name.trim().toLowerCase(), g]))
  const liveGroupIdByDeptId = new Map<string, string>()
  for (const dept of postOrg?.departments ?? []) {
    if (dept.linkedGroupId) {
      liveGroupIdByDeptId.set(dept.deptId, dept.linkedGroupId)
    }
  }
  const existingByGroupId = new Map(
    (postOrg?.groupMeta ?? args.existingGroupMeta ?? []).map((m) => [m.groupId, m])
  )
  const liveBotIds = new Set(args.liveBots.map((b) => b.id))
  const liveBotIdByLowerName = new Map(
    args.liveBots.map((b) => [b.name.trim().toLowerCase(), b.id])
  )

  let applied = 0
  for (const meta of entries) {
    const mappedDeptId = meta.departmentId
      ? (args.departmentIdMap.get(meta.departmentId) ?? meta.departmentId)
      : undefined
    const targetGroupId =
      (liveGroupById.has(meta.groupId) ? meta.groupId : undefined) ??
      (mappedDeptId ? liveGroupIdByDeptId.get(mappedDeptId) : undefined) ??
      (meta.groupName ? liveGroupByLowerName.get(meta.groupName.trim().toLowerCase())?.id : undefined)
    if (!targetGroupId) {
      continue
    }
    const existing = existingByGroupId.get(targetGroupId)
    if (args.mode === 'merge' && hasCustomGroupMeta(existing)) {
      continue
    }
    const mappedLeader = meta.leaderBotId
      ? (args.botIdMap.get(meta.leaderBotId) ??
        (liveBotIds.has(meta.leaderBotId) ? meta.leaderBotId : null))
      : null
    const resolvedLeaderId =
      mappedLeader ??
      (meta.leaderBotName
        ? (liveBotIdByLowerName.get(meta.leaderBotName.trim().toLowerCase()) ?? null)
        : null)
    await setPelagoGroupMeta(
      {
        groupId: targetGroupId,
        kind: meta.kind,
        customKindLabel:
          args.mode === 'replace' ? (meta.customKindLabel ?? null) : meta.customKindLabel,
        leaderBotId:
          resolvedLeaderId ?? (args.mode === 'replace' ? null : undefined),
        purpose: args.mode === 'replace' ? (meta.purpose ?? null) : meta.purpose
      },
      args.target
    ).catch((err: unknown) => {
      if (!isLegacySnapshotRpcError(err)) {
        throw err
      }
    })
    applied += 1
  }
  return applied
}

/** Imports an employee's private `MEMORY.md` facts via `bots.memory.edit` / `bots.memory.forget` (add-before-forget). */
export async function importBotPrivateMemory(args: {
  bot: Bot
  incomingMemory: string
  mode: PelagoSnapshotImportMode
  target: PelagoOrgRpcTarget
}): Promise<number> {
  const uniqueIncoming: { text: string; key: string }[] = []
  const incomingKeys = new Set<string>()
  for (const fact of parseBotMemoryFacts(args.incomingMemory)) {
    if (uniqueIncoming.length >= MAX_BOT_MEMORY_IMPORT_FACTS) {
      break
    }
    const text = fact.text.trim()
    if (text.length === 0 || text.length > MAX_BOT_MEMORY_FACT_CHARS) {
      continue
    }
    const key = normalizeMemoryKey(text)
    if (incomingKeys.has(key)) {
      continue
    }
    incomingKeys.add(key)
    uniqueIncoming.push({ text, key })
  }
  const liveMemory = (await readBotMemoryForSnapshot(args.bot, args.target)) ?? ''
  const existingFacts = parseBotMemoryFacts(liveMemory)
    .map((f) => f.text.trim())
    .filter((text) => text.length > 0)
  const existingKeys = new Set(existingFacts.map(normalizeMemoryKey))
  const toAdd = uniqueIncoming.filter((item) => !existingKeys.has(item.key))
  let added = 0
  for (const item of [...toAdd].toReversed()) {
    await callRuntimeRpc(args.target, 'bots.memory.edit', {
      botId: args.bot.id,
      text: item.text
    }).catch((err: unknown) => {
      if (!isLegacySnapshotRpcError(err)) {
        throw err
      }
    })
    added += 1
  }
  if (args.mode === 'replace') {
    for (const oldText of existingFacts) {
      if (
        oldText.length <= MAX_BOT_MEMORY_FACT_CHARS &&
        !incomingKeys.has(normalizeMemoryKey(oldText))
      ) {
        await callRuntimeRpc(args.target, 'bots.memory.forget', {
          botId: args.bot.id,
          fact: oldText
        }).catch((err: unknown) => {
          if (!isLegacySnapshotRpcError(err)) {
            throw err
          }
        })
      }
    }
  }
  return added
}
