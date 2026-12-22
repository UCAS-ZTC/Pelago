// Zero-secret exporter and two-pass importer for `.pelago.json` v2 Shared Topics & AI Employee roster.
import type { Bot } from '../../../../shared/bot-types'
import {
  PELAGO_SNAPSHOT_MAX_BOTS,
  PELAGO_SNAPSHOT_MAX_TOPICS,
  type PelagoCompanySnapshot,
  type PelagoSnapshotBot,
  type PelagoSnapshotImportMode,
  type PelagoSnapshotSharedTopic
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from '../../../../shared/model-fabric/model-fabric-schemas'
import {
  readZtcSharedTopic,
  saveZtcSharedTopic
} from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'
import { isLegacySnapshotRpcError } from './pelago-company-snapshot-patch'
import { importBotPrivateMemory } from './pelago-company-snapshot-group-meta'
import {
  mapBoundedSnapshotReads,
  readBotMemoryForSnapshot,
  readBotSoulForSnapshot
} from './pelago-company-snapshot-skills'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

const MAX_SHARED_TOPIC_EXPORT_CHARS = 200_000
const SNAPSHOT_READ_CONCURRENCY = 6

type BotsListRpcResponse = { bots?: Bot[] }

export async function listLiveHostBotsForSnapshot(target: PelagoOrgRpcTarget): Promise<Bot[]> {
  try {
    const res = await callRuntimeRpc<BotsListRpcResponse>(target, 'bots.list', {})
    return Array.isArray(res?.bots) ? res.bots : []
  } catch {
    return []
  }
}

/** Exports `_shared/memory/*.md` topics and portable zero-secret employee metadata + custom SOUL.md (no keys/paths). */
export async function exportSnapshotTopicsAndBots(
  target: PelagoOrgRpcTarget,
  topicNames: readonly string[]
): Promise<{
  sharedTopics: PelagoSnapshotSharedTopic[] | undefined
  bots: PelagoSnapshotBot[] | undefined
  truncatedTopicsCount: number
  truncatedBotsCount: number
}> {
  const truncatedTopicsCount = Math.max(0, topicNames.length - PELAGO_SNAPSHOT_MAX_TOPICS)
  const [topicResults, liveBots] = await Promise.all([
    mapBoundedSnapshotReads(
      topicNames.slice(0, PELAGO_SNAPSHOT_MAX_TOPICS),
      SNAPSHOT_READ_CONCURRENCY,
      async (name): Promise<PelagoSnapshotSharedTopic | null> => {
        try {
          const res = await readZtcSharedTopic(name, target)
          return typeof res.content === 'string'
            ? { name, content: sliceAtCodeUnitLimit(res.content, MAX_SHARED_TOPIC_EXPORT_CHARS) }
            : null
        } catch {
          return null
        }
      }
    ),
    listLiveHostBotsForSnapshot(target)
  ])

  const sharedTopics = topicResults.filter((t): t is PelagoSnapshotSharedTopic => t !== null)
  const truncatedBotsCount = Math.max(0, liveBots.length - PELAGO_SNAPSHOT_MAX_BOTS)
  const cappedBots = liveBots.slice(0, PELAGO_SNAPSHOT_MAX_BOTS)
  const [botSouls, botMemories] = await Promise.all([
    mapBoundedSnapshotReads(cappedBots, SNAPSHOT_READ_CONCURRENCY, (bot) =>
      readBotSoulForSnapshot(bot, target)
    ),
    mapBoundedSnapshotReads(cappedBots, SNAPSHOT_READ_CONCURRENCY, (bot) =>
      readBotMemoryForSnapshot(bot, target)
    )
  ])
  const nameById = new Map(liveBots.map((b) => [b.id, b.name]))
  const bots: PelagoSnapshotBot[] = cappedBots.map((bot, idx) => {
    const soul = botSouls[idx]
    const memory = botMemories[idx]
    return {
      snapshotBotId: bot.id,
      name: bot.name,
      agent: bot.agent,
      ...(bot.org?.role ? { role: bot.org.role } : {}),
      ...(bot.org?.title ? { title: bot.org.title.slice(0, 48) } : {}),
      ...(bot.org?.level ? { level: bot.org.level.slice(0, 16) } : {}),
      ...(bot.org?.authority ? { authority: bot.org.authority } : {}),
      ...(bot.permissionMode ? { permissionMode: bot.permissionMode } : {}),
      ...(bot.org?.departmentId !== undefined ? { departmentId: bot.org.departmentId } : {}),
      ...(bot.org?.managerBotId && nameById.has(bot.org.managerBotId)
        ? { managerName: nameById.get(bot.org.managerBotId)! }
        : {}),
      ...(soul !== undefined ? { soul } : {}),
      ...(memory !== undefined ? { memory } : {}),
      ...(bot.inheritSharedSoul !== undefined ? { inheritSharedSoul: bot.inheritSharedSoul } : {}),
      ...(bot.inheritSharedMemory !== undefined
        ? { inheritSharedMemory: bot.inheritSharedMemory }
        : {}),
      ...(bot.inheritSharedSkills !== undefined
        ? { inheritSharedSkills: bot.inheritSharedSkills }
        : {}),
      ...(bot.modelPolicy != null ? { modelPolicy: bot.modelPolicy } : {}),
      ...(bot.modelFabric != null ? { modelFabric: bot.modelFabric } : {}),
      ...(bot.webAccessEnabled !== undefined ? { webAccessEnabled: bot.webAccessEnabled } : {})
    }
  })

  return {
    sharedTopics: sharedTopics.length > 0 ? sharedTopics : undefined,
    bots: bots.length > 0 ? bots : undefined,
    truncatedTopicsCount,
    truncatedBotsCount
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

function canApplyModelFabricSelection(
  selection: NonNullable<PelagoSnapshotBot['modelFabric']>,
  knownProviderIds?: ReadonlySet<string> | null,
  knownRouteGroupIds?: ReadonlySet<string> | null
): boolean {
  if (selection.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
    return knownRouteGroupIds ? knownRouteGroupIds.has(selection.modelId) : false
  }
  return knownProviderIds ? knownProviderIds.has(selection.providerId) : false
}

/** Applies incoming Shared Topics & AI Employees with two-pass manager linking (merge or replace). */
export async function importSnapshotTopicsAndBots(args: {
  incoming: PelagoCompanySnapshot
  existingTopics: readonly string[]
  departmentIdMap?: ReadonlyMap<string, string>
  knownProviderIds?: ReadonlySet<string> | null
  knownRouteGroupIds?: ReadonlySet<string> | null
  target: PelagoOrgRpcTarget
  mode: PelagoSnapshotImportMode
}): Promise<{ topicsApplied: number; botsApplied: number; botIdMap: Map<string, string> }> {
  const {
    incoming,
    existingTopics,
    departmentIdMap,
    knownProviderIds,
    knownRouteGroupIds,
    target,
    mode
  } = args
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

  const botIdMap = new Map<string, string>()
  const incomingBots = incoming.bots ?? []
  if (incomingBots.length === 0) {
    return { topicsApplied, botsApplied: 0, botIdMap }
  }

  const liveBots = await listLiveHostBotsForSnapshot(target)
  const botByLowerName = new Map(liveBots.map((b) => [b.name.trim().toLowerCase(), b]))
  const appliedBots: { spec: PelagoSnapshotBot; botId: string }[] = []

  // Pass 1: Create missing employees (or update existing in replace mode) without manager edges.
  for (const spec of incomingBots) {
    const key = spec.name.trim().toLowerCase()
    const existing = botByLowerName.get(key)
    let botId: string
    let targetBot: Bot
    if (!existing) {
      const created = await callRuntimeRpc<{ bot: Bot }>(target, 'bots.create', {
        name: spec.name,
        agent: spec.agent,
        skipFirstRun: true
      })
      botId = created.bot.id
      targetBot = created.bot
      botByLowerName.set(key, created.bot)
    } else if (mode === 'replace') {
      botId = existing.id
      targetBot = existing
    } else {
      if (spec.snapshotBotId) {
        botIdMap.set(spec.snapshotBotId, existing.id)
      }
      continue
    }
    if (spec.snapshotBotId) {
      botIdMap.set(spec.snapshotBotId, botId)
    }

    const inheritSharedSoul = spec.inheritSharedSoul ?? (mode === 'replace' ? true : undefined)
    const inheritSharedMemory = spec.inheritSharedMemory ?? (mode === 'replace' ? true : undefined)
    const inheritSharedSkills = spec.inheritSharedSkills ?? (mode === 'replace' ? true : undefined)
    await callRuntimeRpc(target, 'bots.org.configureBot', {
      botId,
      agent: spec.agent,
      ...(spec.soul !== undefined ? { soulText: spec.soul } : {}),
      ...(inheritSharedSoul !== undefined ? { inheritSharedSoul } : {}),
      ...(inheritSharedMemory !== undefined ? { inheritSharedMemory } : {}),
      ...(inheritSharedSkills !== undefined ? { inheritSharedSkills } : {})
    }).catch((err: unknown) => {
      if (!isLegacySnapshotRpcError(err)) {
        throw err
      }
    })

    const botUpdates: Record<string, unknown> = {
      ...(spec.modelPolicy !== undefined
        ? { modelPolicy: spec.modelPolicy }
        : mode === 'replace'
          ? { modelPolicy: null }
          : {}),
      ...(spec.permissionMode !== undefined
        ? { permissionMode: spec.permissionMode }
        : mode === 'replace'
          ? { permissionMode: null }
          : {}),
      ...(spec.modelFabric &&
      canApplyModelFabricSelection(spec.modelFabric, knownProviderIds, knownRouteGroupIds)
        ? { modelFabric: spec.modelFabric }
        : mode === 'replace'
          ? { modelFabric: null }
          : {}),
      ...(spec.webAccessEnabled !== undefined
        ? { webAccessEnabled: spec.webAccessEnabled }
        : mode === 'replace'
          ? { webAccessEnabled: null }
          : {})
    }
    if (Object.keys(botUpdates).length > 0) {
      await callRuntimeRpc(target, 'bots.update', { botId, updates: botUpdates }).catch(
        (err: unknown) => {
          if (!isLegacySnapshotRpcError(err)) {
            throw err
          }
        }
      )
    }
    if (typeof spec.memory === 'string') {
      await importBotPrivateMemory({ bot: targetBot, incomingMemory: spec.memory, mode, target })
    }

    appliedBots.push({ spec, botId })
  }

  // Pass 2: Wire org roles, remapped departments, authority, level, and reporting lines topologically.
  for (const { spec, botId } of orderBotsManagersFirst(appliedBots)) {
    const hasOrgFields =
      spec.role !== undefined ||
      spec.departmentId !== undefined ||
      spec.title !== undefined ||
      spec.level !== undefined ||
      spec.authority !== undefined ||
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
      level: spec.level ? spec.level.slice(0, 16) : mode === 'replace' ? null : undefined,
      authority: spec.authority !== undefined ? spec.authority : mode === 'replace' ? null : undefined,
      departmentId: mappedDeptId ?? (mode === 'replace' ? null : undefined),
      managerBotId: safeManagerBotId
    }).catch((err: unknown) => {
      if (!isLegacySnapshotRpcError(err)) {
        throw err
      }
    })
  }

  return { topicsApplied, botsApplied: appliedBots.length, botIdMap }
}
