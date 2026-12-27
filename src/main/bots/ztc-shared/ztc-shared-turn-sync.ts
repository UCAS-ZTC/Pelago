// ZTC shared prompt, shared memory & department charter/memory preamble builder and mid-session live diff injector.
import { isBotGroupMemberSession } from '../../../shared/bots/bot-group'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { normalizeOrgTerminology } from '../../../shared/ztc-bots/pelago-org-terminology'
import {
  ztcBotSharedMemoryEnabled,
  ztcBotSharedSoulEnabled
} from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { localBotHomeFilesystem, type BotHomeFilesystem } from '../bot-home'
import type { BotTurnContext } from '../bot-turn-context-types'
import {
  type BotMemoryTopics,
  botMemoryKnown,
  botTurnFingerprint as fingerprint,
  readBotMemoryTopics
} from '../bot-turn-memory-update'
import { resolveActivePelagoGroupContext } from '../pelago-org/pelago-group-context-registry'
import {
  buildDepartmentTurnUpdateParts,
  deptBaselineFromSnapshot,
  EMPTY_DEPT_TURN_BASELINE,
  readBotDepartmentTurnSnapshot,
  type DeptTurnBaseline
} from './ztc-department-turn-sync'
import {
  readZtcSharedRawFiles,
  ztcSharedBotsFolder,
  type ZtcSharedRawFiles
} from './ztc-shared-bot-store'
import { readZtcSharedDefaults } from './ztc-shared-defaults-and-skills'
import {
  ZTC_SHARED_BOT_RULE_LINES,
  ZTC_SHARED_BOT_TOOL_LINES,
  ztcSharedBotRuleLines,
  ztcSharedBotToolLines,
  buildGroupAndTerminologyTurnUpdates,
  buildSharedFilesTurnUpdates,
  buildZtcSharedPreambleParts,
  hasMeaningfulSharedMemory,
  hasMeaningfulSharedSoul,
  mergeSharedTurnPlans,
  orgTerminologyTurnKey,
  quotedZtcSharedMemory,
  type ZtcSharedBotFlags
} from './ztc-shared-topics-preamble'

export {
  ZTC_SHARED_BOT_RULE_LINES,
  ZTC_SHARED_BOT_TOOL_LINES,
  ztcSharedBotRuleLines,
  ztcSharedBotToolLines,
  buildZtcSharedPreambleParts,
  quotedZtcSharedMemory,
  type ZtcSharedBotFlags
}

type SharedTurnFs = Pick<BotHomeFilesystem, 'readText'> &
  Partial<Pick<BotHomeFilesystem, 'listNames' | 'statFile'>>

export type ZtcSharedTurnTrackerOptions = {
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  getLocale?: () => string | undefined
}

type SharedSessionGiven = {
  botId: string
  fromDelivered: boolean
  soul: string | null
  memory: string | null
  memoryText: string | null
  topics: BotMemoryTopics | null
  topicsPromise: Promise<BotMemoryTopics> | null
  dept: DeptTurnBaseline | null
  deptPromise: Promise<DeptTurnBaseline> | null
  groupPurpose: string | null
  groupPurposePromise: Promise<string | null> | null
  terminologyKey: string | null
  terminologyPromise: Promise<string | null> | null
}

type SharedSessionTrack = { botId: string; active: SharedSessionGiven; byHandle: Map<string, SharedSessionGiven> }

async function resolvePendingBaselines(entry: SharedSessionGiven, useMem: boolean): Promise<void> {
  if (useMem && entry.topics === null && entry.topicsPromise) {
    entry.topics = await entry.topicsPromise.catch(() => new Map())
    entry.topicsPromise = null
  }
  if (entry.dept === null && entry.deptPromise) {
    entry.dept = await entry.deptPromise.catch(() => ({ ...EMPTY_DEPT_TURN_BASELINE }))
    entry.deptPromise = null
  }
  if (entry.groupPurposePromise) {
    entry.groupPurpose = await entry.groupPurposePromise.catch(() => null)
    entry.groupPurposePromise = null
  }
  if (entry.terminologyPromise) {
    entry.terminologyKey = await entry.terminologyPromise.catch(() => null)
    entry.terminologyPromise = null
  }
}

/**
 * Tracks what each running bot session last received of ~/.orca/bots/_shared and its department
 * charter/memory so edits by the owner or another bot hot-reload on the very next turn without restarting.
 */
export function createZtcSharedTurnTracker(
  fs: SharedTurnFs = localBotHomeFilesystem,
  getFlags: (botId: string) => ZtcSharedBotFlags | null = () => null,
  botsRoot?: string,
  options?: ZtcSharedTurnTrackerOptions
) {
  const sessions = new BoundedMap<string, SharedSessionTrack>({ maxEntries: 500 })
  const { listDepartments, getLocale } = options ?? {}
  const readTopics = (): Promise<BotMemoryTopics> =>
    readBotMemoryTopics(fs, ztcSharedBotsFolder(botsRoot))
  const readDept = (botId: string, flags: ZtcSharedBotFlags | null) =>
    readBotDepartmentTurnSnapshot({
      botId,
      orgDepartmentId: flags?.org?.departmentId,
      fs,
      botsRoot,
      listDepartments
    })

  return {
    forget(sessionId: string): void {
      sessions.delete(sessionId)
    },

    launched(sessionId: string, botId: string, shared: ZtcSharedRawFiles | null, delivered: boolean, handleKey?: string): void {
      const existing = sessions.get(sessionId)
      const sameBot = existing?.botId === botId ? existing : undefined
      const key = handleKey?.trim() || undefined
      if (!delivered && sameBot) {
        const priorForHandle = key ? sameBot.byHandle.get(key) : !sameBot.active.fromDelivered ? sameBot.active : undefined
        if (priorForHandle) { sameBot.active = priorForHandle; return }
      }
      const flags = getFlags(botId)
      const useSoul = ztcBotSharedSoulEnabled(flags)
      const useMem = ztcBotSharedMemoryEnabled(flags)
      const seededTopics: BotMemoryTopics | null =
        delivered && useMem && shared?.topics
          ? new Map(shared.topics.map((t) => [t.name, { fingerprint: t.fingerprint ?? fingerprint(t.content), text: t.content }]))
          : !delivered && useMem ? new Map() : null
      const entry: SharedSessionGiven = {
        botId,
        fromDelivered: delivered,
        soul: delivered && useSoul && hasMeaningfulSharedSoul(shared?.soul) ? fingerprint(shared?.soul ?? null) : null,
        memory: delivered && useMem && hasMeaningfulSharedMemory(shared?.memory) ? fingerprint(shared?.memory ?? null) : null,
        memoryText: delivered && useMem && hasMeaningfulSharedMemory(shared?.memory) ? botMemoryKnown(null, shared?.memory ?? null) : null,
        topics: seededTopics,
        topicsPromise:
          delivered && useMem && seededTopics === null
            ? readTopics().then((t) => ((entry.topics ??= t), t))
            : null,
        dept: delivered ? null : { ...EMPTY_DEPT_TURN_BASELINE },
        deptPromise: delivered
          ? readDept(botId, flags).then((snap) => {
              const baseline = deptBaselineFromSnapshot(snap)
              entry.dept ??= baseline
              return baseline
            })
          : null,
        groupPurpose: null,
        groupPurposePromise:
          delivered && isBotGroupMemberSession(sessionId)
            ? resolveActivePelagoGroupContext(sessionId).then((ctx) => {
                const val = ctx?.purpose?.trim() || null
                entry.groupPurpose ??= val
                return val
              })
            : null,
        terminologyKey: delivered
          ? null
          : orgTerminologyTurnKey(normalizeOrgTerminology(undefined), getLocale?.()),
        terminologyPromise: delivered
          ? readZtcSharedDefaults(fs, botsRoot)
              .then((d) => {
                const key = orgTerminologyTurnKey(d.orgTerminology, getLocale?.())
                entry.terminologyKey ??= key
                return key
              })
              .catch(() => null)
          : null
      }
      const byHandle = sameBot ? sameBot.byHandle : new Map<string, SharedSessionGiven>()
      if (key) { byHandle.set(key, entry) }
      sessions.set(sessionId, { botId, active: entry, byHandle })
    },

    async plan(sessionId: string): Promise<{ text: string; commit: () => void } | null> {
      const entry = sessions.get(sessionId)?.active
      if (!entry) {
        return null
      }
      const flags = getFlags(entry.botId)
      const useSoul = ztcBotSharedSoulEnabled(flags)
      const useMem = ztcBotSharedMemoryEnabled(flags)
      await resolvePendingBaselines(entry, useMem)
      const prevDept: DeptTurnBaseline = entry.dept ?? EMPTY_DEPT_TURN_BASELINE
      const [files, topics, curDept, curGroupCtx, curDefaults] = await Promise.all([
        useSoul || useMem ? readZtcSharedRawFiles(fs, botsRoot) : Promise.resolve(null),
        useMem ? readTopics() : Promise.resolve(null),
        readDept(entry.botId, flags),
        isBotGroupMemberSession(sessionId)
          ? resolveActivePelagoGroupContext(sessionId)
          : Promise.resolve(null),
        entry.terminologyKey !== null
          ? readZtcSharedDefaults(fs, botsRoot).catch(() => null)
          : Promise.resolve(null)
      ])
      const soulFp = files && hasMeaningfulSharedSoul(files.soul) ? fingerprint(files.soul) : null
      const memFp =
        files && hasMeaningfulSharedMemory(files.memory) ? fingerprint(files.memory) : null
      const parts = buildSharedFilesTurnUpdates({
        useSoul,
        useMem,
        files,
        soulFp,
        memFp,
        prevSoul: entry.soul,
        prevMem: entry.memory,
        prevMemText: entry.memoryText,
        prevTopics: entry.topics,
        curTopics: topics
      })
      parts.push(...buildDepartmentTurnUpdateParts(prevDept, curDept))
      const orgHot = buildGroupAndTerminologyTurnUpdates({
        curGroupCtx,
        prevGroupPurpose: entry.groupPurpose,
        curOrgTerminology: curDefaults?.orgTerminology ?? null,
        prevTerminologyKey: entry.terminologyKey,
        locale: getLocale?.()
      })
      parts.push(...orgHot.parts)
      const { curGroupPurpose, curTerminologyKey } = orgHot

      if (parts.length === 0) {
        return null
      }
      return {
        text: parts.join('\n\n'),
        commit: () => {
          const live = sessions.get(sessionId)?.active
          if (!live || live !== entry) {
            return
          }
          if (useSoul && files) {
            live.soul = soulFp
          }
          if (useMem && files) {
            live.memory = memFp
            live.memoryText = botMemoryKnown(live.memoryText, files.memory)
            if (topics) {
              live.topics = topics
            }
          }
          live.dept = deptBaselineFromSnapshot(curDept, prevDept)
          if (isBotGroupMemberSession(sessionId)) {
            live.groupPurpose = curGroupPurpose
          }
          if (curTerminologyKey !== null) {
            live.terminologyKey = curTerminologyKey
          }
        }
      }
    }
  }
}

export type ZtcSharedBotTurnContext = Omit<BotTurnContext, 'launched'> & {
  launched: (...args: [...Parameters<BotTurnContext['launched']>, provider?: string]) => void
}

/** Wraps an existing `BotTurnContext` with live shared-soul, shared-memory, and department charter/memory hot-reload. */
export function withZtcSharedTurnContext(
  base: BotTurnContext,
  fs: SharedTurnFs = localBotHomeFilesystem,
  getFlags: (botId: string) => ZtcSharedBotFlags | null = () => null,
  botsRoot?: string,
  options?: ZtcSharedTurnTrackerOptions
): ZtcSharedBotTurnContext {
  const tracker = createZtcSharedTurnTracker(fs, getFlags, botsRoot, options)
  return {
    ...base,
    launched: (sessionId, botId, folder, files, delivered, rules, provider) => {
      tracker.launched(sessionId, botId, files.shared ?? null, delivered, provider)
      base.launched(sessionId, botId, folder, files, delivered, rules)
    },
    plan: async (sessionId, message, held, clientMessageId) =>
      mergeSharedTurnPlans(
        await base.plan(sessionId, message, held, clientMessageId),
        await tracker.plan(sessionId).catch(() => null)
      ),
    launchUpdate: async (sessionId, message, held) =>
      mergeSharedTurnPlans(
        base.launchUpdate ? await base.launchUpdate(sessionId, message, held) : null,
        await tracker.plan(sessionId).catch(() => null)
      )
  }
}
