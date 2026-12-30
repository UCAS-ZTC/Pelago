// One turn of an employee has no limit of steps: long work ends when it is done, when the owner stops it, or when its
// budget is used up. Only one that goes in circles and does not listen is stopped here.
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import { REPEAT_REFUSAL } from './pelago-direct-repeat-guard'

/** Steps in a row that were nothing but refused repeats. */
const MAX_REFUSED_STEPS = 3

/** Shown to the owner in their language: see pelago-direct-notice-i18n.ts. */
const WENT_IN_CIRCLES_MESSAGE =
  'Stopped: the same thing was asked for again and again, and nothing new came of it.'

/** Called after the tools of each step: what to tell the owner when it is time to stop, else null. */
export function createCirclesWatch(messages: readonly ModelFabricIrMessage[]): () => string | null {
  let refusedSteps = 0
  return () => {
    const results = (messages.at(-1)?.parts ?? []).filter((part) => part.kind === 'tool_result')
    const isRefused = results.length > 0 && results.every((part) => part.text.includes(REPEAT_REFUSAL))
    refusedSteps = isRefused ? refusedSteps + 1 : 0
    return refusedSteps >= MAX_REFUSED_STEPS ? WENT_IN_CIRCLES_MESSAGE : null
  }
}
