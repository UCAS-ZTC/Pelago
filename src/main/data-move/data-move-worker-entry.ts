// The thread of the mover. Everything that reads, copies or checks happens here.
import { parentPort, workerData } from 'node:worker_threads'
import { setTimeout as wait } from 'node:timers/promises'
import { visitWayBack } from './data-move-back'
import type { DataMoveControl, DataMoveProgress } from './data-move-control'
import { realDataMoveDisk } from './data-move-disk'
import type { DataMoveKeys } from './data-move-keys'
import { pointToStopAt } from './data-move-no-window'
import { DataMovePutOff } from './data-move-put-off'
import { countDataMove } from './data-move-run'
import { visitDataMove, type DataMoveSessionDeps } from './data-move-session'
import { volumesOfThisComputer } from './data-move-space'
import { keepPutOff } from './data-move-status'
import { watchOldFolders } from './data-move-watch'
import {
  CALLED_OFF,
  HELD,
  type DataMoveFromThread,
  type DataMoveToThread,
  type DataMoveWork
} from './data-move-worker-protocol'

// Electron reads an `.asar` file as a folder; here it is a file like any other.
process.noAsar = true

const work = workerData as DataMoveWork
const flags = new Int32Array(work.control)
const tell = (message: DataMoveFromThread): void => parentPort?.postMessage(message)

let lastTold = 0
function progress(now: DataMoveProgress): void {
  // Thousands of small files must not become thousands of messages.
  if (now.step !== 'copy' || now.files === now.totalFiles || Date.now() - lastTold > 100) {
    lastTold = Date.now()
    tell({ kind: 'progress', progress: now })
  }
}

const control: DataMoveControl = {
  progress,
  check: async () => {
    while (Atomics.load(flags, HELD) === 1 && Atomics.load(flags, CALLED_OFF) === 0) {
      await wait(100)
    }
    if (Atomics.load(flags, CALLED_OFF) === 1) {
      throw new DataMovePutOff('later')
    }
  }
}

let asked = 0
const answers = new Map<number, (message: DataMoveToThread) => void>()
parentPort?.on('message', (message: DataMoveToThread) => {
  answers.get(message.id)?.(message)
  answers.delete(message.id)
})
function ask(build: (id: number) => DataMoveFromThread): Promise<DataMoveToThread> {
  const id = ++asked
  return new Promise((resolve) => {
    answers.set(id, resolve)
    tell(build(id))
  })
}

const keys: DataMoveKeys = {
  reseal: async (from, to, text) => {
    const answer = await ask((id) => ({ kind: 'ask-reseal', id, from, to, text }))
    if (answer.kind !== 'resealed' || answer.putOff !== null || answer.result === null) {
      // In the app there is always a key; without one the tools would lose theirs by the move.
      throw new DataMovePutOff('keys-do-not-open', 'putOff' in answer ? answer.putOff : null)
    }
    return answer.result
  }
}

async function main(): Promise<void> {
  const shared = {
    plan: work.plan,
    disk: realDataMoveDisk,
    volumes: volumesOfThisComputer,
    control
  }
  let bytes: number | null = null
  try {
    if (work.work === 'count') {
      const { list: _list, ...count } = await countDataMove(shared)
      tell({ kind: 'counted', count })
      return
    }
    if (work.work === 'watch') {
      const now = new Date()
      const watch = await watchOldFolders(
        work.plan,
        realDataMoveDisk,
        now,
        work.countsAsStart === true
      )
      tell({ kind: 'watched', watch })
      return
    }
    const session: DataMoveSessionDeps = {
      ...shared,
      control: {
        ...control,
        progress: (now) => {
          bytes = now.totalBytes || bytes
          progress(now)
        }
      },
      keys,
      now: () => new Date(),
      reached: async (point) => {
        if (point === pointToStopAt()) {
          process.kill(process.pid, 'SIGKILL')
        }
      },
      takeOrcaData: work.takeOrcaData,
      claudeProjects: work.claudeProjects,
      openOneKey: async () => {
        const answer = await ask((id) => ({ kind: 'ask-key', id }))
        return answer.kind === 'key' ? answer.result : 'does-not-open'
      }
    }
    tell(
      work.work === 'back'
        ? { kind: 'back', outcome: await visitWayBack(session) }
        : { kind: 'outcome', outcome: await visitDataMove(session) }
    )
  } catch (error) {
    if (work.work === 'watch') {
      console.warn('[data-move] Could not look at the old folders:', error)
      tell({ kind: 'watched', watch: null })
      return
    }
    const record = await keepPutOff(work.plan, error, new Date().toISOString(), bytes)
    tell({ kind: 'put-off', reason: record.reason, detail: record.detail })
  } finally {
    parentPort?.close()
  }
}

void main()
