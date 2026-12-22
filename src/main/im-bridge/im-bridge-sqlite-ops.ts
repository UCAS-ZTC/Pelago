// Bots DB worker operation table for ImBridgeSqliteStore (off-main-thread SQLite access).
import { join } from 'node:path'
import type { ImBridgeSqliteStore } from './im-bridge-sqlite-store'

export const IM_BRIDGE_DB_OPS = [
  'upsertPendingReply',
  'listPendingReplies',
  'updatePendingReplyProgress',
  'markPendingReplyError',
  'deletePendingReply',
  'deletePendingRepliesForSession',
  'deletePendingRepliesForChannel',
  'pruneExpiredPendingReplies',
  'upsertPendingPrompt',
  'listPendingPrompts',
  'deletePendingPromptByTarget',
  'deletePendingPromptsForChannel',
  'loadApprovalState',
  'saveApprovalState',
  'getKv',
  'setKv',
  'countDurableWork'
] as const satisfies readonly (keyof ImBridgeSqliteStore)[]

export type ImBridgeDbOp = (typeof IM_BRIDGE_DB_OPS)[number]

export type ImBridgeDbRemote = {
  [K in ImBridgeDbOp]: ImBridgeSqliteStore[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : never
}

export function imBridgeStoreFile(dataDir: string): string {
  return join(dataDir, 'pelago-im-bridge.sqlite')
}

export function isImBridgeDbOp(op: string): op is ImBridgeDbOp {
  return IM_BRIDGE_DB_OPS.some((entry) => entry === op)
}

export function callImBridgeDbOp(
  store: ImBridgeSqliteStore,
  op: ImBridgeDbOp,
  args: readonly unknown[]
): unknown {
  const method: (...args: never[]) => unknown = store[op]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: args crossed the worker boundary from ImBridgeDbRemote.
  return method.apply(store, args as never[])
}

export function inProcessImBridgeDb(store: () => ImBridgeSqliteStore): ImBridgeDbRemote {
  const remote = Object.fromEntries(
    IM_BRIDGE_DB_OPS.map((op) => [
      op,
      async (...args: unknown[]) => callImBridgeDbOp(store(), op, args)
    ])
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the store method of that name.
  return remote as unknown as ImBridgeDbRemote
}
