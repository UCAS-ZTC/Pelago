// Crash-safe async persistence for A2A per-token sliding-window rate-limit timestamps across restarts.
import { dirname, join } from 'node:path'
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'
import {
  normalizeFileQueueKey,
  readLastGoodJson,
  writeLastGoodJson
} from '../model-fabric/lastgood-json-file'

const RATELIMIT_FILENAME = 'pelago-a2a-ratelimit-state.json'
const HOUR_MS = 60 * 60_000
const MAX_TOKENS = 64
const MAX_HITS_PER_TOKEN = 5_000
const fileQueues = new Map<string, Promise<unknown>>()

export type PelagoA2aRateLimitSnapshot = {
  version: 1
  hitsByToken: Record<string, number[]>
}

export function defaultPelagoA2aRateLimitPath(configFilePath: string): string {
  return join(dirname(configFilePath), RATELIMIT_FILENAME)
}

function validateSnapshot(raw: unknown): PelagoA2aRateLimitSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || hasForbiddenJsonKey(raw)) {
    return null
  }
  const obj = raw as Record<string, unknown>
  if (obj.version !== 1) {
    return null
  }
  const hitsRaw = obj.hitsByToken
  if (!hitsRaw || typeof hitsRaw !== 'object' || Array.isArray(hitsRaw)) {
    return null
  }
  const hitsByToken: Record<string, number[]> = {}
  let count = 0
  for (const [tokenId, list] of Object.entries(hitsRaw)) {
    if (
      count >= MAX_TOKENS ||
      !tokenId ||
      tokenId === '__proto__' ||
      tokenId === 'constructor' ||
      tokenId === 'prototype' ||
      !Array.isArray(list)
    ) {
      continue
    }
    const nums = list
      .filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0)
      .slice(-MAX_HITS_PER_TOKEN)
    if (nums.length > 0) {
      hitsByToken[tokenId] = nums
      count += 1
    }
  }
  return { version: 1, hitsByToken }
}

function runKeyedOp<T>(filePath: string, task: () => Promise<T>): Promise<T> {
  const key = normalizeFileQueueKey(filePath)
  const prior = fileQueues.get(key) ?? Promise.resolve()
  const run = prior.then(task, task)
  const settled = run.then(
    () => undefined,
    () => undefined
  )
  fileQueues.set(key, settled)
  void settled.then(() => {
    if (fileQueues.get(key) === settled) {
      fileQueues.delete(key)
    }
  })
  return run
}

export type PelagoA2aRateLimitStore = {
  load: (now?: number) => Promise<Record<string, number[]>>
  save: (hitsByToken: Record<string, number[]>) => Promise<void>
}

export type PelagoA2aRateLimitPersistence = {
  hydrate: (target: { hydrate: (snap: Record<string, number[]>) => void }) => Promise<void>
  enqueueSave: (snapshot: Record<string, number[]>) => void
  flush: () => Promise<void>
}

export function createPelagoA2aRateLimitPersistence(
  store?: PelagoA2aRateLimitStore
): PelagoA2aRateLimitPersistence {
  let hydrated = false
  let chain: Promise<void> = Promise.resolve()
  return {
    hydrate: async (target) => {
      if (hydrated || !store) {
        return
      }
      hydrated = true
      target.hydrate(await store.load().catch(() => ({})))
    },
    enqueueSave: (snapshot) => {
      if (!store) {
        return
      }
      chain = chain.then(() => store.save(snapshot)).catch(() => undefined)
    },
    flush: () => chain.catch(() => undefined)
  }
}

export function resolvePelagoA2aRateLimitStore(options: {
  explicit?: PelagoA2aRateLimitStore
  configStoreFilePath?: string
  hasCustomConfigStore: boolean
  defaultConfigPath: () => string
}): PelagoA2aRateLimitStore | undefined {
  if (options.explicit) {
    return options.explicit
  }
  if (options.configStoreFilePath) {
    return createPelagoA2aRateLimitStore(defaultPelagoA2aRateLimitPath(options.configStoreFilePath))
  }
  return options.hasCustomConfigStore
    ? undefined
    : createPelagoA2aRateLimitStore(defaultPelagoA2aRateLimitPath(options.defaultConfigPath()))
}

export function createPelagoA2aRateLimitStore(filePath: string): PelagoA2aRateLimitStore {
  return {
    load: (now = Date.now()) =>
      runKeyedOp(filePath, async () => {
        const res = await readLastGoodJson(filePath, validateSnapshot).catch(() => null)
        if (!res || res.status === 'missing') {
          return {}
        }
        const cutoff = now - HOUR_MS
        const fresh: Record<string, number[]> = {}
        for (const [tokenId, list] of Object.entries(res.value.hitsByToken)) {
          const kept = list.filter((ts) => ts > cutoff).slice(-MAX_HITS_PER_TOKEN)
          if (kept.length > 0) {
            fresh[tokenId] = kept
          }
        }
        return fresh
      }),
    save: (hitsByToken) =>
      runKeyedOp(filePath, async () => {
        const snapshot: PelagoA2aRateLimitSnapshot = { version: 1, hitsByToken }
        await writeLastGoodJson(filePath, snapshot, validateSnapshot, {
          ownerTag: 'pelago-a2a-ratelimit'
        })
      })
  }
}
