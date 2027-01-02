// What stopping a run reached beyond the run itself, for whoever stopped it.
import { BoundedMap } from '../../../shared/collections/bounded-map'
import type { MatterStopResult } from '../../../shared/ztc-bots/pelago-matter-stop-contract'

const results = new BoundedMap<string, MatterStopResult>({ maxEntries: 64 })

export const rememberRunStop = (runId: string, result: MatterStopResult): void => {
  results.set(runId, result)
}

export const runStopResult = (runId: string): MatterStopResult | null => results.get(runId) ?? null
