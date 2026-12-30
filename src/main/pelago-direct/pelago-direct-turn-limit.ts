// How long one turn of an employee may go on. A long piece of work needs many steps, so the limit is high; one that
// goes in circles and does not listen is stopped long before, and one that comes near the limit hands in what it has.
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import { REPEAT_REFUSAL } from './pelago-direct-repeat-guard'
import { appendUserPartsToIrMessages } from './pelago-direct-steering'

export const PELAGO_DIRECT_MAX_ITERATIONS = 150
/** Steps in a row that were nothing but refused repeats. */
const MAX_REFUSED_STEPS = 3
const STEPS_TO_FINISH = 4

/** Shown to the owner in their language: see pelago-direct-notice-i18n.ts. */
const WENT_IN_CIRCLES_MESSAGE = 'Stopped: the same thing was asked for again and again, and nothing new came of it.'
const tooManyStepsMessage = (steps: number): string =>
  `Stopped after ${steps} steps in one go. Send "continue" to let it go on from here.`

const FINISH_NOW =
  `[Pelago: this turn ends after ${STEPS_TO_FINISH} more steps. Finish now: save what you have, hand it in or answer, and say plainly what is still missing. Start nothing new.]`

export function createTurnLimit(messages: ModelFabricIrMessage[]): {
  /** Called ahead of each step: tells the model in time that the end is near. */
  warnNearEnd: (step: number, maxSteps: number) => void
  /** Called after the tools of a step: what to tell the owner when it is time to stop, else null. */
  goesInCircles: () => string | null
  tooManySteps: (steps: number) => string
} {
  let refusedSteps = 0
  let isWarned = false
  return {
    warnNearEnd(step, maxSteps) {
      if (!isWarned && maxSteps > STEPS_TO_FINISH * 2 && step === maxSteps - STEPS_TO_FINISH + 1) {
        isWarned = true
        appendUserPartsToIrMessages(messages, [{ kind: 'text', text: FINISH_NOW }])
      }
    },
    goesInCircles() {
      const results = (messages.at(-1)?.parts ?? []).filter((part) => part.kind === 'tool_result')
      const isRefused = results.length > 0 && results.every((part) => part.text.includes(REPEAT_REFUSAL))
      refusedSteps = isRefused ? refusedSteps + 1 : 0
      return refusedSteps >= MAX_REFUSED_STEPS ? WENT_IN_CIRCLES_MESSAGE : null
    },
    tooManySteps: tooManyStepsMessage
  }
}
