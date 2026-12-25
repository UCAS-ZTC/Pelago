// Process-level singleton & off-main-thread bots-db-worker binding for Pelago Model Ledger SQLite database.
import { botsRootFolder } from '../bot-home'
import {
  createModelLedgerRemote,
  inProcessModelLedger,
  pelagoModelLedgerStoreFile,
  type BotsDbWorkerCaller,
  type PelagoModelLedgerRemote
} from '../db-worker/pelago-model-ledger-ops'
import { PelagoModelLedgerStore } from './pelago-model-ledger-store'

let hostLedgerSingleton: { path: string; store: PelagoModelLedgerStore } | null = null
let boundLedgerWorker: BotsDbWorkerCaller | null = null
let warnedMainThreadAccessWhileWorkerBound = false

/** Binds the runtime's shared bots DB worker so ledger reads/writes execute off the main thread. */
export function bindHostModelLedgerWorker(client: BotsDbWorkerCaller | null): void {
  boundLedgerWorker = client
  warnedMainThreadAccessWhileWorkerBound = false
}

export function hasBoundHostModelLedgerWorker(): boolean {
  return boundLedgerWorker !== null
}

export function getHostModelLedgerStore(botsRoot = botsRootFolder()): PelagoModelLedgerStore {
  if (boundLedgerWorker) {
    const message =
      '[pelago-model-ledger] Direct main-thread getHostModelLedgerStore() called while bots-db-worker is bound; use getHostModelLedgerRemote() instead.'
    if (process.env.VITEST || process.env.NODE_ENV === 'test') {
      throw new Error(message)
    }
    if (!warnedMainThreadAccessWhileWorkerBound) {
      warnedMainThreadAccessWhileWorkerBound = true
      console.warn(message)
    }
  }
  const path = pelagoModelLedgerStoreFile(botsRoot)
  if (hostLedgerSingleton?.path === path && !hostLedgerSingleton.store.isClosed) {
    return hostLedgerSingleton.store
  }
  const prev = hostLedgerSingleton
  hostLedgerSingleton = null
  prev?.store.close()
  const store = PelagoModelLedgerStore.open(path)
  hostLedgerSingleton = { path, store }
  return store
}

/** Returns the off-main-thread worker remote when bound, otherwise wraps `fallbackSync` in-process (for isolated unit tests). */
export function resolveModelLedgerRemote(
  fallbackSync: () => PelagoModelLedgerStore,
  botsRoot?: string
): PelagoModelLedgerRemote {
  if (boundLedgerWorker) {
    const client = boundLedgerWorker
    return createModelLedgerRemote(client, () => pelagoModelLedgerStoreFile(botsRoot ?? botsRootFolder()))
  }
  return inProcessModelLedger(fallbackSync)
}

export function getHostModelLedgerRemote(botsRoot?: string): PelagoModelLedgerRemote {
  return resolveModelLedgerRemote(() => getHostModelLedgerStore(botsRoot ?? botsRootFolder()), botsRoot)
}

export function closeHostModelLedgerStore(): void {
  const prev = hostLedgerSingleton
  hostLedgerSingleton = null
  prev?.store.close()
}
