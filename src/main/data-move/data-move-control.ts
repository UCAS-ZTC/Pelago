// What a running move tells the window, and how the window holds it or calls it off.
import { setTimeout as wait } from 'node:timers/promises'
import { DataMovePutOff } from './data-move-put-off'

/** The steps in the order the owner sees them. */
export type DataMoveStep =
  | 'count'
  | 'copy'
  | 'databases'
  | 'compare'
  | 'switch'
  | 'check'
  | 'finish'

export type DataMoveProgress = {
  step: DataMoveStep
  files: number
  totalFiles: number
  bytes: number
  totalBytes: number
}

export type DataMoveControl = {
  progress: (progress: DataMoveProgress) => void
  /** Waits while the owner holds the move; throws when the owner wants it later. */
  check: () => Promise<void>
}

export const quietControl: DataMoveControl = { progress: () => {}, check: async () => {} }

/** Held and called off from outside, for the window. */
export function createDataMoveControl(
  progress: DataMoveControl['progress']
): DataMoveControl & { hold: () => void; goOn: () => void; later: () => void } {
  let held = false
  let calledOff = false
  return {
    progress,
    check: async () => {
      while (held && !calledOff) {
        await wait(100)
      }
      if (calledOff) {
        throw new DataMovePutOff('later')
      }
    },
    hold: () => {
      held = true
    },
    goOn: () => {
      held = false
    },
    later: () => {
      calledOff = true
    }
  }
}
