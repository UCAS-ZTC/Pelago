// The mover works on a thread of its own, so the window stays alive. Only the main thread can open a
// sealed value; the thread asks it and never keeps what it gets.
import type { DataMoveProgress } from './data-move-control'
import type { ResealedKeys } from './data-move-keys'
import type { DataMovePlan } from './data-move-plan'
import type { DataMovePutOffReason } from './data-move-put-off'
import type { DataMoveOutcome } from './data-move-session'
import type { WayBackOutcome } from './data-move-back'
import type { OldFolderWatch } from './data-move-watch'

export type DataMoveWork = {
  plan: DataMovePlan
  /** `count` reads only. `back`: to the earlier version. `watch`: looks at the old folders. */
  work: 'count' | 'move' | 'back' | 'watch'
  /** For `watch`: this look belongs to a start of Pelago. */
  countsAsStart?: boolean
  takeOrcaData: boolean
  /** Where Claude keeps its transcripts. */
  claudeProjects: string[]
  /** Two numbers both threads see: held, and called off. */
  control: SharedArrayBuffer
}

export const HELD = 0
export const CALLED_OFF = 1

export type DataMoveCounted = {
  files: number
  bytes: number
  needed: number
  free: number
  enough: boolean
  withoutDownloads: boolean
}

export type DataMoveFromThread =
  | { kind: 'progress'; progress: DataMoveProgress }
  | { kind: 'ask-key'; id: number }
  | { kind: 'ask-reseal'; id: number; from: string; to: string; text: string }
  | { kind: 'counted'; count: DataMoveCounted }
  | { kind: 'outcome'; outcome: DataMoveOutcome }
  | { kind: 'back'; outcome: WayBackOutcome }
  | { kind: 'watched'; watch: OldFolderWatch | null }
  | { kind: 'put-off'; reason: DataMovePutOffReason; detail: string | null }

export type DataMoveToThread =
  | { kind: 'key'; id: number; result: 'opened' | 'nothing-sealed' | 'does-not-open' }
  | { kind: 'resealed'; id: number; result: ResealedKeys | null; putOff: string | null }
