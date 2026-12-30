// The bots DB worker: every bot SQLite store's SQL runs here, off the runtime's thread. One request
// at a time (the client serializes them), each answered by one store call.
import { parentPort } from 'node:worker_threads'
import { BotItemError } from '../bot-item-error'
import { callBotItemsOp, isBotItemsOp } from '../bot-items-ops'
import { BotItemsStore } from '../bot-items-store'
import { callBotWorkOp, isBotWorkOp } from '../bot-work-ops'
import { BotWorkStore } from '../bot-work-store'
import { callZtcCardsOp, isZtcCardsOp } from '../ztc-cards/ztc-cards-ops'
import { ZtcCardsStore } from '../ztc-cards/ztc-cards-store'
import { callZtcEventsOp, isZtcEventsOp } from '../ztc-events/ztc-events-ops'
import { ZtcEventsStore } from '../ztc-events/ztc-events-store'
import { callPelagoOrgOp, isPelagoOrgOp } from '../pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../pelago-org/pelago-org-store'
import {
  callPelagoArtifactsOp,
  isPelagoArtifactsOp
} from '../pelago-artifacts/pelago-artifacts-ops'
import { PelagoArtifactsStore } from '../pelago-artifacts/pelago-artifacts-store'
import {
  callPelagoPipelinesOp,
  isPelagoPipelinesOp
} from '../pelago-pipelines/pelago-pipelines-ops'
import { PelagoPipelinesStore } from '../pelago-pipelines/pelago-pipelines-store'
import { callImBridgeDbOp, isImBridgeDbOp } from '../../im-bridge/im-bridge-sqlite-ops'
import { ImBridgeSqliteStore } from '../../im-bridge/im-bridge-sqlite-store'
import {
  callPelagoModelLedgerOp,
  isPelagoModelLedgerOp
} from './pelago-model-ledger-ops'
import { PelagoModelLedgerStore } from '../pelago-model-routing/pelago-model-ledger-store'
import {
  inspectPelagoSqliteDatabases,
  reclaimPelagoSqliteDatabases
} from '../../sqlite/pelago-storage-reclaim-worker'
import {
  checkPelagoSqliteDatabaseHealth,
  type SqliteHealthCheckOptions
} from '../../sqlite/pelago-sqlite-health-check'
import type { PelagoDiscoveredDatabase } from '../../sqlite/pelago-storage-discovery'
import type {
  BotsDbStoreName,
  BotsDbWorkerRequest,
  BotsDbWorkerResponse
} from './bots-db-worker-protocol'
import { installWorkerSendLedger } from '../../worker-threads/worker-send-ledger'

installWorkerSendLedger('orca-bots-db')

const IDLE_SHRINK_MS = 30_000
let idleShrinkTimer: ReturnType<typeof setTimeout> | undefined

/** A store the worker opened: runs one named call, or answers that it has no such call. */
type OpenStore = {
  call: (op: string, args: readonly unknown[]) => { found: boolean; value?: unknown }
  shrinkMemory: () => void
  dispose: () => void
}

function openItems(path: string): OpenStore {
  const store = BotItemsStore.open(path)
  return {
    call: (op, args) =>
      isBotItemsOp(op) ? { found: true, value: callBotItemsOp(store, op, args) } : { found: false },
    shrinkMemory: () => store.shrinkMemory(),
    dispose: () => store.dispose()
  }
}

function openWork(path: string): OpenStore {
  const store = BotWorkStore.open(path)
  return {
    call: (op, args) =>
      isBotWorkOp(op) ? { found: true, value: callBotWorkOp(store, op, args) } : { found: false },
    shrinkMemory: () => store.shrinkMemory(),
    dispose: () => store.dispose()
  }
}

function openCards(path: string): OpenStore {
  const store = ZtcCardsStore.open(path)
  return {
    call: (op, args) =>
      isZtcCardsOp(op) ? { found: true, value: callZtcCardsOp(store, op, args) } : { found: false },
    shrinkMemory: () => store.shrinkMemory(),
    dispose: () => store.dispose()
  }
}

function openEvents(path: string): OpenStore {
  const store = ZtcEventsStore.open(path)
  return {
    call: (op, args) =>
      isZtcEventsOp(op)
        ? { found: true, value: callZtcEventsOp(store, op, args) }
        : { found: false },
    shrinkMemory: () => store.shrinkMemory(),
    dispose: () => store.dispose()
  }
}

function openOrg(path: string): OpenStore {
  const store = PelagoOrgStore.open(path)
  return {
    call: (op, args) =>
      isPelagoOrgOp(op)
        ? { found: true, value: callPelagoOrgOp(store, op, args) }
        : { found: false },
    shrinkMemory: () => store.shrinkMemory(),
    dispose: () => store.dispose()
  }
}

function openArtifacts(path: string): OpenStore {
  const store = PelagoArtifactsStore.open(path)
  return {
    call: (op, args) =>
      isPelagoArtifactsOp(op)
        ? { found: true, value: callPelagoArtifactsOp(store, op, args) }
        : { found: false },
    shrinkMemory: () => store.shrinkMemory(),
    dispose: () => store.dispose()
  }
}

function openPipelines(path: string): OpenStore {
  const store = PelagoPipelinesStore.open(path)
  return {
    call: (op, args) =>
      isPelagoPipelinesOp(op)
        ? { found: true, value: callPelagoPipelinesOp(store, op, args) }
        : { found: false },
    shrinkMemory: () => store.shrinkMemory(),
    dispose: () => store.dispose()
  }
}

function openImBridge(path: string): OpenStore {
  const store = ImBridgeSqliteStore.open(path)
  return {
    call: (op, args) =>
      isImBridgeDbOp(op)
        ? { found: true, value: callImBridgeDbOp(store, op, args) }
        : { found: false },
    shrinkMemory: () => store.shrinkMemory(),
    dispose: () => store.dispose()
  }
}

function openModelLedger(path: string): OpenStore {
  const store = PelagoModelLedgerStore.open(path)
  return {
    call: (op, args) =>
      isPelagoModelLedgerOp(op)
        ? { found: true, value: callPelagoModelLedgerOp(store, op, args) }
        : { found: false },
    shrinkMemory: () => store.shrinkMemory(),
    dispose: () => store.dispose()
  }
}

function openStorage(_path: string): OpenStore {
  return {
    call: (op, args) => {
      const entries = (Array.isArray(args[0]) ? args[0] : []) as readonly PelagoDiscoveredDatabase[]
      if (op === 'inspect') {
        return { found: true, value: inspectPelagoSqliteDatabases(entries) }
      }
      if (op === 'reclaim') {
        for (const store of opened.values()) {
          store.shrinkMemory()
        }
        return { found: true, value: reclaimPelagoSqliteDatabases(entries) }
      }
      if (op === 'healthCheck') {
        const entry = args[0] as PelagoDiscoveredDatabase | undefined
        if (!entry) {
          return { found: false }
        }
        const options = (args[1] as SqliteHealthCheckOptions | undefined) ?? {}
        return { found: true, value: checkPelagoSqliteDatabaseHealth(entry, options) }
      }
      return { found: false }
    },
    shrinkMemory: () => undefined,
    dispose: () => undefined
  }
}

/** Each store this worker hosts, by the name requests carry. */
const STORES: Record<BotsDbStoreName, (path: string) => OpenStore> = {
  items: openItems,
  work: openWork,
  cards: openCards,
  events: openEvents,
  org: openOrg,
  artifacts: openArtifacts,
  pipelines: openPipelines,
  imBridge: openImBridge,
  modelLedger: openModelLedger,
  storage: openStorage
}

const opened = new Map<string, OpenStore>()

function storeFor(name: BotsDbStoreName, path: string): OpenStore {
  const key = `${name}\0${path}`
  let store = opened.get(key)
  if (!store) {
    store = STORES[name](path)
    opened.set(key, store)
  }
  return store
}

/** Exported for tests, which run it in process behind the same async boundary. */
export function handleBotsDbRequest(request: BotsDbWorkerRequest): BotsDbWorkerResponse {
  try {
    if (!Object.hasOwn(STORES, request.store)) {
      throw new Error(`The bots DB worker has no ${request.store} store.`)
    }
    const result = storeFor(request.store, request.path).call(request.op, request.args)
    if (!result.found) {
      throw new Error(`The bots DB worker has no ${request.store}.${request.op}.`)
    }
    return { id: request.id, ok: true, value: result.value }
  } catch (error) {
    if (error instanceof BotItemError) {
      return { id: request.id, ok: false, error: error.message, code: error.code, data: error.data }
    }
    return {
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

function clearIdleShrink(): void {
  if (idleShrinkTimer !== undefined) {
    clearTimeout(idleShrinkTimer)
    idleShrinkTimer = undefined
  }
}

function scheduleIdleShrink(): void {
  clearIdleShrink()
  idleShrinkTimer = setTimeout(() => {
    idleShrinkTimer = undefined
    for (const store of opened.values()) {
      store.shrinkMemory()
    }
  }, IDLE_SHRINK_MS)
  idleShrinkTimer.unref?.()
}

/** Closes every open file; the next request reopens. */
export function closeBotsDbStores(): void {
  clearIdleShrink()
  for (const store of opened.values()) {
    store.dispose()
  }
  opened.clear()
}

const port = parentPort
if (port) {
  port.on('message', (request: BotsDbWorkerRequest) => {
    clearIdleShrink()
    port.postMessage(handleBotsDbRequest(request))
    scheduleIdleShrink()
  })
  port.on('close', closeBotsDbStores)
}
