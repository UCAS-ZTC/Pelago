// Bots DB worker operation table for ZtcEventsStore (off-main-thread SQLite access).
import { join } from 'node:path'
import type { ZtcEventsStore } from './ztc-events-store'

export const ZTC_EVENTS_OPS = [
  'listRules',
  'getRule',
  'upsertRule',
  'toggleRule',
  'recordRuleOutcome',
  'deleteRule',
  'listActiveGuards',
  'upsertGuard',
  'deleteGuardsForRule',
  'updateDispatchAsyncOutcome',
  'appendEvent',
  'getEvent',
  'listEvents',
  'listEventPage',
  'appendDispatch',
  'latestRuleRuns',
  'getTrace',
  'listDispatchesKeyset',
  'listFinishedDispatches',
  'listWakeBotNewChatDispatches',
  'pruneOld'
] as const satisfies readonly (keyof ZtcEventsStore)[]

export type ZtcEventsOp = (typeof ZTC_EVENTS_OPS)[number]

export type ZtcEventsRemote = {
  [K in ZtcEventsOp]: ZtcEventsStore[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : never
}

export function ztcEventsStoreFile(userDataPath: string): string {
  return join(userDataPath, 'ztc-events.sqlite')
}

export function isZtcEventsOp(op: string): op is ZtcEventsOp {
  return ZTC_EVENTS_OPS.some((entry) => entry === op)
}

export function callZtcEventsOp(
  store: ZtcEventsStore,
  op: ZtcEventsOp,
  args: readonly unknown[]
): unknown {
  const method: (...args: never[]) => unknown = store[op]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: args crossed the worker boundary from ZtcEventsRemote.
  return method.apply(store, args as never[])
}

export function inProcessZtcEvents(store: () => ZtcEventsStore): ZtcEventsRemote {
  const remote = Object.fromEntries(
    ZTC_EVENTS_OPS.map((op) => [
      op,
      async (...args: unknown[]) => callZtcEventsOp(store(), op, args)
    ])
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each op forwards its own arguments to the store method of that name.
  return remote as unknown as ZtcEventsRemote
}
