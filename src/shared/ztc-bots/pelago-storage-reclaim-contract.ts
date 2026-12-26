// Shared RPC contracts and DTOs for Pelago SQLite storage diagnostics & one-click Reclaim Space.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const PelagoStorageDiagnosticsParams = lazyZodSchema(() => z.object({}).strict())
export const PelagoStorageReclaimParams = lazyZodSchema(() => z.object({}).strict())

export type PelagoStorageDatabaseCategory =
  | 'company-org'
  | 'pipelines'
  | 'artifacts'
  | 'model-routing'
  | 'cards'
  | 'search-index'
  | 'session-journal'
  | 'profile-state'
  | 'orchestration'
  | 'bot-runtime'
  | 'other'

export type PelagoStorageAutoVacuumMode = 'none' | 'full' | 'incremental'

export type PelagoStorageDatabaseDiagnostics = {
  path: string
  name: string
  category: PelagoStorageDatabaseCategory
  bytes: number
  walBytes: number
  reclaimableBytes: number
  autoVacuum: PelagoStorageAutoVacuumMode
}

export type PelagoStorageDiagnosticsSnapshot = {
  totalBytes: number
  databaseBytes: number
  walBytes: number
  reclaimableBytes: number
  databaseCount: number
  databases: PelagoStorageDatabaseDiagnostics[]
  measuredAt: number
}

export type PelagoStorageReclaimMode = 'incremental' | 'vacuum' | 'checkpoint-only' | 'skipped'

export type PelagoStorageReclaimDatabaseResult = {
  path: string
  name: string
  category: PelagoStorageDatabaseCategory
  beforeBytes: number
  afterBytes: number
  reclaimedBytes: number
  mode: PelagoStorageReclaimMode
}

export type PelagoStorageReclaimResult = {
  beforeBytes: number
  afterBytes: number
  reclaimedBytes: number
  databaseCount: number
  walBytesBefore: number
  walBytesAfter: number
  databases: PelagoStorageReclaimDatabaseResult[]
  completedAt: number
}
