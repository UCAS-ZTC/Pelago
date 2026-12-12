// Process-level singleton lifecycle for the host Pelago Model Ledger SQLite database.
import { join } from 'node:path'
import { botsRootFolder } from '../bot-home'
import { ztcSharedBotsFolder } from '../ztc-shared/ztc-shared-bot-store'
import { PelagoModelLedgerStore } from './pelago-model-ledger-store'

let hostLedgerSingleton: { path: string; store: PelagoModelLedgerStore } | null = null

export function getHostModelLedgerStore(botsRoot = botsRootFolder()): PelagoModelLedgerStore {
  const path = join(ztcSharedBotsFolder(botsRoot), 'pelago-model-ledger.sqlite')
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

export function closeHostModelLedgerStore(): void {
  const prev = hostLedgerSingleton
  hostLedgerSingleton = null
  prev?.store.close()
}
