// Bots DB worker operation table for ZtcCardsStore (off-main-thread SQLite access).
import { join } from 'node:path'
import type { ZtcCardsStore } from './ztc-cards-store'

export const ZTC_CARDS_OPS = [
  'list',
  'get',
  'upsert',
  'patchPoint',
  'updateMeta',
  'remove',
  'removeByBot',
  'pruneExpired'
] as const satisfies readonly (keyof ZtcCardsStore)[]

export type ZtcCardsOp = (typeof ZTC_CARDS_OPS)[number]

export type ZtcCardsRemote = {
  [K in ZtcCardsOp]: ZtcCardsStore[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : never
}

export function ztcCardsStoreFile(userDataPath: string): string {
  return join(userDataPath, 'bot-cards.sqlite')
}

export function isZtcCardsOp(op: string): op is ZtcCardsOp {
  return ZTC_CARDS_OPS.some((entry) => entry === op)
}

export function callZtcCardsOp(
  store: ZtcCardsStore,
  op: ZtcCardsOp,
  args: readonly unknown[]
): unknown {
  const method: (...args: never[]) => unknown = store[op]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: args crossed the worker boundary from ZtcCardsRemote.
  return method.apply(store, args as never[])
}

export function inProcessZtcCards(store: () => ZtcCardsStore): ZtcCardsRemote {
  const remote = Object.fromEntries(
    ZTC_CARDS_OPS.map((op) => [op, async (...args: unknown[]) => callZtcCardsOp(store(), op, args)])
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the store method of that name.
  return remote as unknown as ZtcCardsRemote
}
