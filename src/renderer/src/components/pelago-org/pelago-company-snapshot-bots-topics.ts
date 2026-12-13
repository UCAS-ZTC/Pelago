// Zero-secret exporter and two-pass importer for `.pelago.json` v2 Shared Topics & AI Employee roster.
import type { Bot } from '../../../../shared/bot-types'
import type {
  PelagoCompanySnapshot,
  PelagoSnapshotBot,
  PelagoSnapshotImportMode,
  PelagoSnapshotSharedTopic
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import {
  readZtcSharedTopic,
  saveZtcSharedTopic
} from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { isLegacySnapshotRpcError } from './pelago-company-snapshot-patch'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

type BotsListRpcResponse = { bots?: Bot[] }

export async function listLiveHostBotsForSnapshot(target: PelagoOrgRpcTarget): Promise<Bot[]> {
  try {
    const res = await callRuntimeRpc<BotsListRpcResponse>(target, 'bots.list', {})
    return Array.isArray(res?.bots) ? res.bots : []
  } catch {
    return []
  }
}

/** Exports `_shared/memory/*.md` topics and portable zero-secret employee metadata (no keys/paths). */
export async function exportSnapshotTopicsAndBots(
  target: PelagoOrgRpcTarget,
  topicNames: readonly string[]
): Promise<{
  sharedTopics: PelagoSnapshotSharedTopic[] | undefined
  bots: PelagoSnapshotBot[] | undefined
}> {
  const [topicResults, liveBots] = await Promise.all([
    Promise.all(
      topicNames.slice(0, 50).map(async (name): Promise<PelagoSnapshotSharedTopic | null> => {
        try {
          const res = await readZtcSharedTopic(name, target)
          return typeof res.content === 'string'
            ? { name, content: res.content.slice(0, 200_000) }
            : null
        } catch {
          return null
        }
      })
    ),
    listLiveHostBotsForSnapshot(target)
  ])

  const sharedTopics = topicResults.filter((t): t is PelagoSnapshotSharedTopic => t !== null)
  const nameById = new Map(liveBots.map((b) => [b.id, b.name]))
  const bots: PelagoSnapshotBot[] = liveBots.slice(0, 50).map((bot) => ({
    name: bot.name,
    agent: bot.agent,
    ...(bot.org?.role ? { role: bot.org.role } : {}),
    ...(bot.org?.title ? { title: bot.org.title.slice(0, 48) } : {}),
    ...(bot.org?.departmentId !== undefined ? { departmentId: bot.org.departmentId } : {}),
    ...(bot.org?.managerBotId && nameById.has(bot.org.managerBotId)
      ? { managerName: nameById.get(bot.org.managerBotId)! }
      : {}),
    ...(bot.inheritSharedSoul !== undefined ? { inheritSharedSoul: bot.inheritSharedSoul } : {}),
    ...(bot.inheritSharedMemory !== undefined
      ? { inheritSharedMemory: bot.inheritSharedMemory }
      : {}),
    ...(bot.inheritSharedSkills !== undefined
      ? { inheritSharedSkills: bot.inheritSharedSkills }
      : {}),
    ...(bot.modelPolicy != null ? { modelPolicy: bot.modelPolicy } : {})
  }))

  return {
    sharedTopics: sharedTopics.length > 0 ? sharedTopics : undefined,
    bots: bots.length > 0 ? bots : undefined
  }
}

/** Orders imported bots topologically so chiefs and managers are assigned before their reports. */
function orderBotsManagersFirst(
  entries: readonly { spec: PelagoSnapshotBot; botId: string }[]
): { spec: PelagoSnapshotBot; botId: string }[] {
  const byLowerName = new Map(entries.map((e) => [e.spec.name.trim().toLowerCase(), e]))
  const visited = new Set<string>()
  const visiting = new Set<string>()
  const ordered: { spec: PelagoSnapshotBot; botId: string }[] = []

  const visit = (entry: { spec: PelagoSnapshotBot; botId: string }): void => {
    const key = entry.spec.name.trim().toLowerCase()
    if (visited.has(key) || visiting.has(key)) {
      return
    }
    visiting.add(key)
    const mgrKey = entry.spec.managerName?.trim().toLowerCase()
    if (mgrKey && mgrKey !== key) {
      const mgr = byLowerName.get(mgrKey)
      if (mgr) {
        visit(mgr)
      }
    }
    visiting.delete(key)
    visited.add(key)
    ordered.push(entry)
  }

  // Chiefs first so single-chief demotion runs before subordinate edge assignment.
  for (const entry of entries) {
    if (entry.spec.role === 'chief') {
      visit(entry)
    }
  }
  for (const entry of entries) {
    visit(entry)
  }
  return ordered
}

/** Applies incoming Shared Topics & AI Employees with two-pass manager linking (merge or replace). */
export async function importSnapshotTopicsAndBots(args: {
  incoming: PelagoCompanySnapshot
  existingTopics: readonly string[]
  departmentIdMap?: ReadonlyMap<string, string>
  target: PelagoOrgRpcTarget
  mode: PelagoSnapshotImportMode
}): Promise<{ topicsApplied: number; botsApplied: number }> {
  const { incoming, existingTopics, departmentIdMap, target, mode } = args
  const existingTopicSet = new Set(existingTopics.map((n) => n.trim().toLowerCase()))
  let topicsApplied = 0
  for (const topic of incoming.sharedTopics ?? []) {
    const key = topic.name.trim().toLowerCase()
    if (mode === 'merge' && existingTopicSet.has(key)) {
      continue
    }
    await saveZtcSharedTopic(topic.name, topic.content, target)
    existingTopicSet.add(key)
    topicsApplied += 1
  }

  const incomingBots = incoming.bots ?? []
  if (incomingBots.length === 0) {
    return { topicsApplied, botsApplied: 0 }
  }

  const liveBots = await listLiveHostBotsForSnapshot(target)
  const botByLowerName = new Map(liveBots.map((b) => [b.name.trim().toLowerCase(), b]))
  const appliedBots: { spec: PelagoSnapshotBot; botId: string }[] = []

  // Pass 1: Create missing employees (or update existing in replace mode) without manager edges.
  for (const spec of incomingBots) {
    const key = spec.name.trim().toLowerCase()
    const existing = botByLowerName.get(key)
    let botId: string
    if (!existing) {
      const created = await callRuntimeRpc<{ bot: Bot }>(target, 'bots.create', {
        name: spec.name,
        agent: spec.agent,
        skipFirstRun: true
      })
      botId = created.bot.id
      botByLowerName.set(key, created.bot)
    } else if (mode === 'replace') {
      botId = existing.id
    } else {
      continue
    }

    await callRuntimeRpc(target, 'bots.org.configureBot', {
      botId,
      agent: spec.agent,
      ...(spec.soul !== undefined ? { soulText: spec.soul } : {}),
      ...(spec.inheritSharedSoul !== undefined
        ? { inheritSharedSoul: spec.inheritSharedSoul }
        : {}),
      ...(spec.inheritSharedMemory !== undefined
        ? { inheritSharedMemory: spec.inheritSharedMemory }
        : {}),
      ...(spec.inheritSharedSkills !== undefined
        ? { inheritSharedSkills: spec.inheritSharedSkills }
        : {})
    }).catch((err: unknown) => {
      if (!isLegacySnapshotRpcError(err)) {
        throw err
      }
    })

    if (spec.modelPolicy !== undefined) {
      await callRuntimeRpc(target, 'bots.update', {
        botId,
        updates: { modelPolicy: spec.modelPolicy }
      }).catch((err: unknown) => {
        if (!isLegacySnapshotRpcError(err)) {
          throw err
        }
      })
    }

    appliedBots.push({ spec, botId })
  }

  // Pass 2: Wire org roles, remapped departments, and reporting lines topologically.
  for (const { spec, botId } of orderBotsManagersFirst(appliedBots)) {
    const hasOrgFields =
      spec.role !== undefined ||
      spec.departmentId !== undefined ||
      spec.title !== undefined ||
      spec.managerName !== undefined
    if (!hasOrgFields && mode !== 'replace') {
      continue
    }
    const manager = spec.managerName
      ? botByLowerName.get(spec.managerName.trim().toLowerCase())
      : null
    const role = spec.role ?? 'member'
    const mappedDeptId = spec.departmentId
      ? (departmentIdMap?.get(spec.departmentId) ?? spec.departmentId)
      : null
    const safeManagerBotId =
      role === 'chief' || manager?.id === botId ? null : (manager?.id ?? null)

    await callRuntimeRpc(target, 'bots.org.assign', {
      botId,
      role,
      title: spec.title ? spec.title.slice(0, 48) : mode === 'replace' ? null : undefined,
      departmentId: mappedDeptId ?? (mode === 'replace' ? null : undefined),
      managerBotId: safeManagerBotId
    }).catch((err: unknown) => {
      if (!isLegacySnapshotRpcError(err)) {
        throw err
      }
    })
  }

  return { topicsApplied, botsApplied: appliedBots.length }
}
