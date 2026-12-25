// Crash-safe JSON config store for Pelago A2A Server & Peer Registry (zero raw secrets persisted).
import { join } from 'node:path'
import {
  PELAGO_A2A_DEFAULT_PORT,
  type PelagoA2aPersistedConfig
} from '../../shared/pelago-a2a/pelago-a2a-contract'
import {
  isSafePublicBaseUrl,
  PelagoA2aPersistedConfigSchema
} from '../../shared/pelago-a2a/pelago-a2a-schemas'
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'
import {
  normalizeFileQueueKey,
  readLastGoodJson,
  writeLastGoodJson
} from '../model-fabric/lastgood-json-file'
import { defaultModelFabricDataDir } from '../model-fabric/model-fabric-key-vault'
import { parseSafeHttpHostHeader } from './pelago-a2a-network'

const CONFIG_FILENAME = 'pelago-a2a-config.json'
const configFileQueues = new Map<string, Promise<unknown>>()

export function defaultPelagoA2aConfigPath(dataDir: string = defaultModelFabricDataDir()): string {
  return join(dataDir, CONFIG_FILENAME)
}

export function createDefaultPelagoA2aConfig(): PelagoA2aPersistedConfig {
  return {
    version: 1,
    server: {
      enabled: false,
      bindHost: '127.0.0.1',
      port: PELAGO_A2A_DEFAULT_PORT,
      publicBaseUrl: null,
      publicCard: true,
      companyName: 'Pelago AI Company',
      companyDescription: '',
      exposedPipelineIds: [],
      tokens: []
    },
    peers: []
  }
}

type PersistedServerExtraFields = {
  allowedHosts?: string[]
  publicOrigin?: string | null
}

function validatePersistedConfig(value: unknown): PelagoA2aPersistedConfig | null {
  if (!value || typeof value !== 'object' || Array.isArray(value) || hasForbiddenJsonKey(value)) {
    return null
  }
  const checked = PelagoA2aPersistedConfigSchema.safeParse(value)
  if (!checked.success) {
    return null
  }
  const rawServer = (value as { server?: Record<string, unknown> }).server
  const extra: PersistedServerExtraFields = {}
  if (rawServer && Array.isArray(rawServer.allowedHosts)) {
    const validHosts: string[] = []
    for (const item of rawServer.allowedHosts.slice(0, 64)) {
      if (typeof item !== 'string') {
        continue
      }
      const safe = parseSafeHttpHostHeader(item)
      if (safe && !validHosts.includes(safe)) {
        validHosts.push(safe)
      }
    }
    if (validHosts.length > 0) {
      extra.allowedHosts = validHosts
    }
  }
  if (rawServer && typeof rawServer.publicOrigin === 'string') {
    const trimmed = rawServer.publicOrigin.trim()
    if (trimmed && trimmed.length <= 300 && isSafePublicBaseUrl(trimmed)) {
      extra.publicOrigin = trimmed
    }
  }
  if (extra.allowedHosts !== undefined || extra.publicOrigin !== undefined) {
    return {
      ...checked.data,
      server: {
        ...checked.data.server,
        ...extra
      } as PelagoA2aPersistedConfig['server']
    }
  }
  return checked.data
}

function runKeyedOp<T>(filePath: string, task: () => Promise<T>): Promise<T> {
  const key = normalizeFileQueueKey(filePath)
  const prior = configFileQueues.get(key) ?? Promise.resolve()
  const run = prior.then(task, task)
  const settled = run.then(
    () => undefined,
    () => undefined
  )
  configFileQueues.set(key, settled)
  void settled.then(() => {
    if (configFileQueues.get(key) === settled) {
      configFileQueues.delete(key)
    }
  })
  return run
}

export type PelagoA2aConfigStore = {
  readonly filePath?: string
  read: () => Promise<PelagoA2aPersistedConfig>
  readIfExists: () => Promise<PelagoA2aPersistedConfig | null>
  write: (config: PelagoA2aPersistedConfig) => Promise<void>
  mutate: (
    fn: (
      current: PelagoA2aPersistedConfig
    ) => Promise<PelagoA2aPersistedConfig> | PelagoA2aPersistedConfig
  ) => Promise<PelagoA2aPersistedConfig>
}

export function createPelagoA2aConfigStore(
  filePath: string = defaultPelagoA2aConfigPath()
): PelagoA2aConfigStore {
  return {
    filePath,
    read: () =>
      runKeyedOp(filePath, async () => {
        const res = await readLastGoodJson(filePath, validatePersistedConfig)
        return res.status === 'missing' ? createDefaultPelagoA2aConfig() : res.value
      }),
    readIfExists: () =>
      runKeyedOp(filePath, async () => {
        const res = await readLastGoodJson(filePath, validatePersistedConfig)
        return res.status === 'missing' ? null : res.value
      }),
    write: (config) =>
      runKeyedOp(filePath, async () => {
        await writeLastGoodJson(filePath, config, validatePersistedConfig, {
          ownerTag: 'pelago-a2a',
          protectHandEdits: true
        })
      }),
    mutate: (fn) =>
      runKeyedOp(filePath, async () => {
        const res = await readLastGoodJson(filePath, validatePersistedConfig)
        const current = res.status === 'missing' ? createDefaultPelagoA2aConfig() : res.value
        const next = await fn(current)
        await writeLastGoodJson(filePath, next, validatePersistedConfig, {
          ownerTag: 'pelago-a2a',
          protectHandEdits: true
        })
        return next
      })
  }
}
