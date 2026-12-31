// Bots DB worker operation table for PelagoArtifactsStore (off-main-thread SQLite access).
import { join } from 'node:path'
import type { PelagoArtifactsStore } from './pelago-artifacts-store'

export const PELAGO_ARTIFACTS_OPS = [
  'save',
  'get',
  'getManySummaries',
  'list',
  'listInWindow',
  'remove',
  'removeByBot',
  'pruneRetention',
  'linkMemoryProvenance',
  'listMemoryProvenance',
  'unlinkMemoryProvenance'
] as const satisfies readonly (keyof PelagoArtifactsStore)[]

export type PelagoArtifactsOp = (typeof PELAGO_ARTIFACTS_OPS)[number]

export type PelagoArtifactsRemote = {
  [K in PelagoArtifactsOp]: PelagoArtifactsStore[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : never
}

export function pelagoArtifactsStoreFile(userDataPath: string): string {
  return join(userDataPath, 'bot-artifacts.sqlite')
}

export function isPelagoArtifactsOp(op: string): op is PelagoArtifactsOp {
  return PELAGO_ARTIFACTS_OPS.some((entry) => entry === op)
}

export function callPelagoArtifactsOp(
  store: PelagoArtifactsStore,
  op: PelagoArtifactsOp,
  args: readonly unknown[]
): unknown {
  const method: (...args: never[]) => unknown = store[op]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: args crossed the worker boundary from PelagoArtifactsRemote.
  return method.apply(store, args as never[])
}

export function inProcessPelagoArtifacts(store: () => PelagoArtifactsStore): PelagoArtifactsRemote {
  const remote = Object.fromEntries(
    PELAGO_ARTIFACTS_OPS.map((op) => [
      op,
      async (...args: unknown[]) => callPelagoArtifactsOp(store(), op, args)
    ])
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the store method of that name.
  return remote as unknown as PelagoArtifactsRemote
}
