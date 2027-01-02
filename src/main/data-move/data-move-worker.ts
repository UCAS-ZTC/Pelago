// Starts the thread of the mover and answers its questions about sealed values.
import { join } from 'node:path'
import {
  currentWorkerEntryLayout,
  resolveWorkerThreadEntryPath
} from '../worker-threads/worker-thread-entry-path'
import { spawnWorkerThread } from '../worker-threads/worker-thread-spawn'
import type { DataMoveProgress } from './data-move-control'
import { keysOfThisProcess, opensASavedKey } from './data-move-keys'
import type { DataMovePlan } from './data-move-plan'
import { DataMovePutOff } from './data-move-put-off'
import type { DataMoveOutcome } from './data-move-session'
import type { WayBackOutcome } from './data-move-back'
import type { OldFolderWatch } from './data-move-watch'
import {
  CALLED_OFF,
  HELD,
  type DataMoveCounted,
  type DataMoveFromThread,
  type DataMoveToThread,
  type DataMoveWork
} from './data-move-worker-protocol'

export type DataMoveResult =
  | { kind: 'counted'; count: DataMoveCounted }
  | { kind: 'outcome'; outcome: DataMoveOutcome }
  | { kind: 'back'; outcome: WayBackOutcome }
  | { kind: 'watched'; watch: OldFolderWatch | null }
  | { kind: 'put-off'; reason: DataMovePutOff['reason']; detail: string | null }

export type RunningDataMove = {
  result: Promise<DataMoveResult>
  hold: () => void
  goOn: () => void
  later: () => void
}

export type DataMoveThreadOptions = {
  plan: DataMovePlan
  work: DataMoveWork['work']
  takeOrcaData?: boolean
  countsAsStart?: boolean
  claudeProjects?: string[]
  onProgress: (progress: DataMoveProgress) => void
  /** Opens one sealed value, to prove the key of this computer works in the new folder. */
  openSealed: (sealed: Buffer) => unknown
  entry?: string
}

export const dataMoveWorkerPath = (moduleDir = __dirname): string =>
  resolveWorkerThreadEntryPath(currentWorkerEntryLayout(moduleDir), 'data-move-worker-entry.js')

/** Where sealed values lie: the home folder, the keys of tools and the data folder of one pair. */
const keyFolders = (plan: DataMovePlan): string[] =>
  plan.roots.flatMap(({ from }) => [from, join(from, 'bot-tool-credentials'), join(from, 'google')])

export function startDataMoveThread(options: DataMoveThreadOptions): RunningDataMove {
  const control = new SharedArrayBuffer(8)
  const flags = new Int32Array(control)
  const data: DataMoveWork = {
    plan: options.plan,
    work: options.work,
    takeOrcaData: options.takeOrcaData === true,
    countsAsStart: options.countsAsStart === true,
    claudeProjects: options.claudeProjects ?? [],
    control
  }
  const worker = spawnWorkerThread(options.entry ?? dataMoveWorkerPath(), {
    name: 'pelago-data-move',
    workerData: data,
    // The list of a large company is held in memory, and nothing else runs in this process.
    resourceLimits: { maxOldGenerationSizeMb: 2048 }
  })
  const answer = (message: DataMoveToThread): void => worker.postMessage(message)
  const result = new Promise<DataMoveResult>((resolve) => {
    worker.on('message', (message: DataMoveFromThread) => {
      switch (message.kind) {
        case 'progress':
          options.onProgress(message.progress)
          break
        case 'ask-key':
          void opensASavedKey(keyFolders(options.plan), options.openSealed).then((found) =>
            answer({ kind: 'key', id: message.id, result: found })
          )
          break
        case 'ask-reseal':
          void keysOfThisProcess.reseal(message.from, message.to, message.text).then(
            (resealed) =>
              answer({ kind: 'resealed', id: message.id, result: resealed, putOff: null }),
            (error: unknown) =>
              answer({
                kind: 'resealed',
                id: message.id,
                result: null,
                putOff: error instanceof DataMovePutOff ? error.detail : 'sealing failed'
              })
          )
          break
        default:
          resolve(message)
      }
    })
    worker.once('error', (error) =>
      resolve({
        kind: 'put-off',
        reason: 'failed',
        detail: error instanceof Error ? error.message : String(error)
      })
    )
    // Without an answer before the end, something ended the thread from outside.
    worker.once('exit', () => resolve({ kind: 'put-off', reason: 'failed', detail: null }))
  })
  return {
    result,
    hold: () => void Atomics.store(flags, HELD, 1),
    goOn: () => void Atomics.store(flags, HELD, 0),
    later: () => void Atomics.store(flags, CALLED_OFF, 1)
  }
}
