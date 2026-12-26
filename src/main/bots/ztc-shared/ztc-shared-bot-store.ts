// ZTC shared bot folder (~/.orca/bots/_shared): global SOUL.md, MEMORY.md, memory/*.md, and skills/.
import { join, resolve } from 'node:path'
import { scoreSharedMemoryLineMatch } from '../../../shared/text/cjk-tokenizer'
import {
  botMemoryChange,
  botMemoryDate,
  editBotMemoryFact,
  parseBotMemoryFacts
} from '../../../shared/bot-memory-lines'
import { quickAddBotMemoryChange } from '../../../shared/bot-memory-quick-add'
import { getDiskBaselineSignature } from '../../../shared/file-write/disk-baseline-signature'
import {
  buildLocalizedSharedMemorySeed,
  buildLocalizedSharedSoulSeed,
  isDefaultZtcSharedMemory,
  isDefaultZtcSharedSoul,
  ZTC_SHARED_FOLDER_NAME,
  ZTC_SHARED_MEMORY_BOT_ID,
  ZTC_SHARED_MEMORY_FILE,
  ZTC_SHARED_SOUL_FILE,
  type ZtcSharedBotSnapshot
} from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { botsRootFolder, localBotHomeFilesystem, type BotHomeFilesystem } from '../bot-home'
import type { BotMemoryRecord } from '../bot-memory-record'
import { readBotMemoryTopics } from '../bot-turn-memory-update'
import { searchSharedBrainDerivedMemory } from '../memory-index/shared-memory-derived-index'
import { readSafeZtcSharedFile, writeSafeZtcSharedFile } from './ztc-shared-safe-fs'
import { readZtcSharedTopic } from './ztc-shared-topic-store'

let sharedMemoryOpChain: Promise<unknown> = Promise.resolve()
const soulWriteChains = new Map<string, Promise<unknown>>()

/** Serializes `_shared/MEMORY.md` read-before + mutation + provenance operations to prevent TOCTOU races. */
export async function serializedZtcSharedMemoryOp<T>(fn: () => Promise<T>): Promise<T> {
  const next = sharedMemoryOpChain.catch(() => undefined).then(fn)
  sharedMemoryOpChain = next
  return next
}

async function serializedZtcSoulOp<T>(botsRoot: string, fn: () => Promise<T>): Promise<T> {
  const key = resolve(botsRoot).toLowerCase()
  const prev = soulWriteChains.get(key) ?? Promise.resolve()
  const next = prev.catch(() => undefined).then(fn)
  soulWriteChains.set(key, next)
  try {
    return await next
  } finally {
    if (soulWriteChains.get(key) === next) {
      soulWriteChains.delete(key)
    }
  }
}

export function ztcSharedBotsFolder(botsRoot: string = botsRootFolder()): string {
  return join(botsRoot, ZTC_SHARED_FOLDER_NAME)
}

export function ztcSharedSkillsFolder(botsRoot: string = botsRootFolder()): string {
  return join(ztcSharedBotsFolder(botsRoot), 'skills')
}

/** Idempotently initializes ~/.orca/bots/_shared without overwriting user-edited files. */
export async function ensureZtcSharedBotFolder(
  fs: Pick<BotHomeFilesystem, 'makeDirectory' | 'writeText'> = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder(),
  locale?: string
): Promise<string> {
  const folder = ztcSharedBotsFolder(botsRoot)
  await fs.makeDirectory(join(folder, 'memory'))
  await fs.makeDirectory(join(folder, 'skills'))
  // `exclusive: true` guarantees existing user-edited SOUL.md / MEMORY.md are never overwritten.
  await fs.writeText(join(folder, ZTC_SHARED_SOUL_FILE), buildLocalizedSharedSoulSeed(locale), {
    exclusive: true
  })
  await fs.writeText(join(folder, ZTC_SHARED_MEMORY_FILE), buildLocalizedSharedMemorySeed(locale), {
    exclusive: true
  })
  return folder
}

export type ZtcSharedTopicSnapshot = {
  name: string
  content: string | null
  fingerprint?: string
}

export type ZtcSharedRawFiles = {
  folder: string
  soul: string | null
  memory: string | null
  topics?: readonly ZtcSharedTopicSnapshot[]
}

/** Non-mutating read of shared global SOUL.md, MEMORY.md, and memory/*.md topic files (returns nulls if folder not yet created). */
export async function readZtcSharedRawFiles(
  fs: Pick<BotHomeFilesystem, 'readText'> &
    Partial<Pick<BotHomeFilesystem, 'listNames' | 'statFile'>> = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder()
): Promise<ZtcSharedRawFiles> {
  const folder = ztcSharedBotsFolder(botsRoot)
  const [soul, memory, topicsMap] = await Promise.all([
    fs.readText(join(folder, ZTC_SHARED_SOUL_FILE)),
    fs.readText(join(folder, ZTC_SHARED_MEMORY_FILE)),
    fs.listNames ? readBotMemoryTopics(fs, folder).catch(() => null) : Promise.resolve(null)
  ])
  const topics: ZtcSharedTopicSnapshot[] | undefined =
    topicsMap && topicsMap.size > 0
      ? [...topicsMap.entries()].map(([name, entry]) => ({
          name,
          content: entry.text,
          fingerprint: entry.fingerprint
        }))
      : undefined
  return { folder, soul, memory, ...(topics ? { topics } : {}) }
}

/** Ensures _shared exists and returns a full snapshot for Settings UI and CLI reads. */
export async function readZtcSharedSnapshot(
  fs: Pick<
    BotHomeFilesystem,
    'readText' | 'listNames' | 'makeDirectory' | 'writeText'
  > = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder(),
  locale?: string
): Promise<ZtcSharedBotSnapshot> {
  const folder = await ensureZtcSharedBotFolder(fs, botsRoot, locale)
  const useSafeLocal = fs === localBotHomeFilesystem
  const [soulRaw, memoryRaw, topicNames] = await Promise.all([
    useSafeLocal
      ? readSafeZtcSharedFile(ZTC_SHARED_SOUL_FILE, botsRoot)
      : fs.readText(join(folder, ZTC_SHARED_SOUL_FILE)),
    useSafeLocal
      ? readSafeZtcSharedFile(ZTC_SHARED_MEMORY_FILE, botsRoot)
      : fs.readText(join(folder, ZTC_SHARED_MEMORY_FILE)),
    fs.listNames(join(folder, 'memory'))
  ])
  const localizedSoulSeed = buildLocalizedSharedSoulSeed(locale)
  const localizedMemorySeed = buildLocalizedSharedMemorySeed(locale)
  const upgradeSeed = async (
    fileName: typeof ZTC_SHARED_SOUL_FILE | typeof ZTC_SHARED_MEMORY_FILE,
    raw: string | null,
    localized: string,
    isDefault: (text: string | null | undefined) => boolean
  ): Promise<string> => {
    if (!locale || raw === null || !isDefault(raw) || raw.trim() === localized.trim()) {
      return raw ?? localized
    }
    try {
      await (useSafeLocal
        ? writeSafeZtcSharedFile(fileName, localized, botsRoot)
        : fs.writeText(join(folder, fileName), localized))
      return localized
    } catch {
      return raw
    }
  }
  const [soul, memory] = await Promise.all([
    upgradeSeed(ZTC_SHARED_SOUL_FILE, soulRaw, localizedSoulSeed, isDefaultZtcSharedSoul),
    upgradeSeed(ZTC_SHARED_MEMORY_FILE, memoryRaw, localizedMemorySeed, isDefaultZtcSharedMemory)
  ])

  return {
    folder,
    soul,
    soulSignature: getDiskBaselineSignature(soul),
    memory,
    topics: topicNames.filter((name) => name.endsWith('.md')).toSorted()
  }
}

export async function writeZtcSharedSoul(
  text: string,
  expectedSignature?: string,
  fs: Pick<
    BotHomeFilesystem,
    'readText' | 'writeText' | 'replaceText' | 'makeDirectory'
  > = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder()
): Promise<
  | { ok: true; soulSignature: string }
  | { ok: false; conflict: true; soul: string; soulSignature: string }
> {
  return serializedZtcSoulOp(botsRoot, async () => {
    const folder = await ensureZtcSharedBotFolder(fs, botsRoot)
    const useSafeLocal = fs === localBotHomeFilesystem
    const path = join(folder, ZTC_SHARED_SOUL_FILE)
    const current =
      (useSafeLocal
        ? await readSafeZtcSharedFile(ZTC_SHARED_SOUL_FILE, botsRoot)
        : await fs.readText(path)) ?? ''
    const currentSignature = getDiskBaselineSignature(current)
    if (expectedSignature !== undefined && expectedSignature !== currentSignature) {
      return { ok: false, conflict: true, soul: current, soulSignature: currentSignature }
    }
    if (useSafeLocal) {
      await writeSafeZtcSharedFile(ZTC_SHARED_SOUL_FILE, text, botsRoot)
    } else if (expectedSignature !== undefined) {
      const replaced = await fs.replaceText(path, current, text)
      if (!replaced) {
        const latest = (await fs.readText(path)) ?? ''
        return {
          ok: false,
          conflict: true,
          soul: latest,
          soulSignature: getDiskBaselineSignature(latest)
        }
      }
    } else {
      await fs.writeText(path, text)
    }
    return { ok: true, soulSignature: getDiskBaselineSignature(text) }
  })
}

/** Adds one fact to ~/.orca/bots/_shared/MEMORY.md with optional bot provenance tag (` · from: <name>`). */
export async function addZtcSharedMemoryFact(
  memory: Pick<BotMemoryRecord, 'change'>,
  input: {
    text: string
    sourceLabel?: string
    by: { kind: 'owner' } | { kind: 'bot'; sessionId: string }
  },
  fs: Pick<BotHomeFilesystem, 'makeDirectory' | 'writeText'> = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder()
): Promise<{ alreadyInMemory: boolean; line: string }> {
  const folder = await ensureZtcSharedBotFolder(fs, botsRoot)
  const cleanText = input.text
    .trim()
    .replace(/\r?\n+/g, ' ')
    .replace(/\s*\u00b7\s*from:/gi, ' - from:')
  const taggedText = input.sourceLabel ? `${cleanText} · from: ${input.sourceLabel}` : cleanText
  let alreadyInMemory = false
  let writtenLine = ''
  await memory.change(ZTC_SHARED_MEMORY_BOT_ID, folder, input.by, (file) => {
    const asked = quickAddBotMemoryChange(file, taggedText, botMemoryDate(new Date()))
    alreadyInMemory = asked.stated
    writtenLine = asked.change.added[0]?.line ?? taggedText
    return asked.change
  })
  return { alreadyInMemory, line: writtenLine }
}

export class ZtcSharedMemoryFactConflictError extends Error {
  readonly code = 'FACT_MISSING_OR_CHANGED' as const

  constructor(message = 'That shared memory changed meanwhile. Refresh and try again.') {
    super(message)
    this.name = 'ZtcSharedMemoryFactConflictError'
  }
}

export async function editZtcSharedMemoryFact(
  memory: Pick<BotMemoryRecord, 'change'>,
  input: { fact?: string; text: string },
  fs: Pick<BotHomeFilesystem, 'makeDirectory' | 'writeText'> = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder()
): Promise<{ alreadyInMemory?: boolean }> {
  const folder = await ensureZtcSharedBotFolder(fs, botsRoot)
  let stated = false
  await memory.change(ZTC_SHARED_MEMORY_BOT_ID, folder, { kind: 'owner' }, (file) => {
    if (input.fact === undefined) {
      const asked = quickAddBotMemoryChange(file, input.text, botMemoryDate(new Date()))
      stated = asked.stated
      return asked.change
    }
    const existing = parseBotMemoryFacts(file).find((entry) => entry.text === input.fact)
    if (!existing) {
      throw new ZtcSharedMemoryFactConflictError()
    }
    return botMemoryChange(file, editBotMemoryFact(file, existing, input.text))
  })
  return input.fact === undefined ? { alreadyInMemory: stated } : {}
}

export async function searchZtcSharedMemory(
  query: string,
  fs: Pick<
    BotHomeFilesystem,
    'readText' | 'listNames' | 'makeDirectory' | 'writeText'
  > = localBotHomeFilesystem,
  botsRoot: string = botsRootFolder()
): Promise<{ file: string; line: string }[]> {
  const snapshot = await readZtcSharedSnapshot(fs, botsRoot)
  const trimmedQuery = query.trim()
  if (!trimmedQuery) {
    return []
  }
  const scored: { file: string; line: string; score: number; order: number }[] = []
  let order = 0
  const scan = (file: string, content: string): void => {
    for (const raw of content.split(/\r?\n/)) {
      const trimmed = raw.trim()
      if (!trimmed) {
        continue
      }
      const score = scoreSharedMemoryLineMatch(trimmed, trimmedQuery)
      if (score > 0) {
        scored.push({ file, line: trimmed, score, order: order++ })
      }
    }
  }
  scan(ZTC_SHARED_MEMORY_FILE, snapshot.memory)
  for (const topic of snapshot.topics) {
    let content: string | null = null
    try {
      content = await readZtcSharedTopic(topic, fs, botsRoot)
    } catch {
      continue
    }
    if (content) {
      scan(`memory/${topic}`, content)
    }
  }
  scored.sort((a, b) => b.score - a.score || a.order - b.order)
  const merged = scored.slice(0, 100).map(({ file, line }) => ({ file, line }))
  if (fs === localBotHomeFilesystem) {
    try {
      const semantic = await searchSharedBrainDerivedMemory(trimmedQuery, { botsRoot, limit: 24 })
      const seen = new Set(merged.map((m) => `${m.file}\0${m.line}`))
      for (const hit of semantic.hits) {
        if (hit.hybridScore <= 0) { continue }
        const relFile = hit.sourceId.startsWith('shared:') ? hit.sourceId.slice(7) : ZTC_SHARED_MEMORY_FILE
        const key = `${relFile}\0${hit.content}`
        if (!seen.has(key)) {
          seen.add(key)
          merged.push({ file: relFile, line: hit.content })
        }
      }
    } catch {
      // Never let optional derived index issues block plain Markdown search.
    }
  }
  return merged.slice(0, 100)
}

export {
  deleteZtcSharedTopic,
  readZtcSharedTopic,
  serializedZtcTopicOp,
  writeZtcSharedTopic,
  writeZtcSharedTopicChecked,
  type WriteZtcSharedTopicResult
} from './ztc-shared-topic-store'
