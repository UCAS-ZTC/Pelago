// Bots DB worker operation table & remote factory for PelagoModelLedgerStore (off-main-thread SQLite access).
import { join } from 'node:path'
import type { PelagoModelLedgerStore } from '../pelago-model-routing/pelago-model-ledger-store'
import { ztcSharedBotsFolder } from '../ztc-shared/ztc-shared-bot-store'
import type { BotsDbStoreName } from './bots-db-worker-protocol'

export const PELAGO_MODEL_LEDGER_OPS = [
  'pruneExpired',
  'getHandoffCheckpoint',
  'saveHandoffCheckpoint',
  'hasUsageEvent',
  'recordUsageEvent',
  'recordOutputCompressionEvent',
  'readBotSpendTotals',
  'readDepartmentSpendTotals',
  'readCompanySpendTotals',
  'readAllSpendTotalsSnapshot',
  'summarizeUsage',
  'summarizeDailyUsage',
  'readSessionSpendUsd',
  'readSessionsSpendUsd',
  'readSessionUsage',
  'readSessionsUsage',
  'clearUsageEvents',
  'loadCacheAffinityActive',
  'upsertCacheAffinityBatch',
  'deleteCacheAffinityScopeKeys',
  'deleteCacheAffinityByProvider',
  'deleteCacheAffinityByKey',
  'deleteCacheAffinityByScopePrefix',
  'deleteCacheAffinityExpired',
  'upsertModelSubrun',
  'getModelSubrun',
  'listModelSubruns',
  'markModelSubrunsDelivered',
  'markRunningModelSubrunsInterrupted'
] as const satisfies readonly (keyof PelagoModelLedgerStore)[]

export type PelagoModelLedgerOp = (typeof PELAGO_MODEL_LEDGER_OPS)[number]

export type PelagoModelLedgerRemote = {
  [K in PelagoModelLedgerOp]: PelagoModelLedgerStore[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : never
}

export type BotsDbWorkerCaller = {
  call: (store: BotsDbStoreName, path: string, op: string, args: unknown[]) => Promise<unknown>
}

export function pelagoModelLedgerStoreFile(botsRoot: string): string {
  return join(ztcSharedBotsFolder(botsRoot), 'pelago-model-ledger.sqlite')
}

export function isPelagoModelLedgerOp(op: string): op is PelagoModelLedgerOp {
  return PELAGO_MODEL_LEDGER_OPS.some((entry) => entry === op)
}

export function callPelagoModelLedgerOp(
  store: PelagoModelLedgerStore,
  op: PelagoModelLedgerOp,
  args: readonly unknown[]
): unknown {
  const method: (...args: never[]) => unknown = store[op]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: args crossed worker boundary from PelagoModelLedgerRemote.
  return method.apply(store, args as never[])
}

export function createModelLedgerRemote(
  client: BotsDbWorkerCaller,
  resolvePath: string | (() => string)
): PelagoModelLedgerRemote {
  const getPath = typeof resolvePath === 'function' ? resolvePath : () => resolvePath
  const remote = Object.fromEntries(
    PELAGO_MODEL_LEDGER_OPS.map((op) => [
      op,
      (...args: unknown[]) => client.call('modelLedger', getPath(), op, args)
    ])
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards to the store method of that name.
  return remote as unknown as PelagoModelLedgerRemote
}

export function inProcessModelLedger(
  store: () => PelagoModelLedgerStore
): PelagoModelLedgerRemote {
  const remote = Object.fromEntries(
    PELAGO_MODEL_LEDGER_OPS.map((op) => [
      op,
      async (...args: unknown[]) => callPelagoModelLedgerOp(store(), op, args)
    ])
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards to the store method of that name.
  return remote as unknown as PelagoModelLedgerRemote
}
