// Leads the owner through the move: question, progress, result. Knows neither Electron nor the disk.
import type { DataMoveAct, DataMoveView } from '../../shared/app-lifecycle/data-move-view'
import type { DataMoveProgress } from './data-move-control'
import type { DataMoveStanding } from './data-move-decide'
import type { DataMovePutOffReason } from './data-move-put-off'
import type { OldTerminals } from './data-move-terminals'
import {
  backDoneView,
  backOfferView,
  backPutOffView,
  countingView,
  movedView,
  offerView,
  orcaView,
  putOffView,
  terminalsView,
  workingView,
  type DataMoveWordsPort
} from './data-move-words'
import type { DataMoveResult, RunningDataMove } from './data-move-worker'

/** The result closes by itself: schedules should not wait for somebody at the screen. */
const RESULT_STAYS_MS = 20_000
/** The speed is believed after this much, or this long. */
const MEASURED_BYTES = 200 * 1024 * 1024
const MEASURED_MS = 15_000

export type DataMoveGuidePorts = {
  words: DataMoveWordsPort
  standing: DataMoveStanding
  show: (view: DataMoveView) => void
  /** The next click; a closed window is `later`. Null after `waitMs` without one. */
  nextAct: (waitMs?: number) => Promise<DataMoveAct | null>
  /** Called for clicks while the work goes on. Returns how to stop listening. */
  onAct: (listener: (act: DataMoveAct) => void) => () => void
  terminals: () => Promise<OldTerminals>
  endTerminals: () => Promise<void>
  work: (options: {
    work: 'count' | 'move' | 'back'
    takeOrcaData: boolean
    onProgress: (progress: DataMoveProgress) => void
  }) => RunningDataMove
  now: () => number
}

/**
 * `old`: Pelago starts with the folders it had. `empty`: the owner leaves Orca's data alone. `back`: the
 * old folders are ready for the earlier version, and this one must not start again.
 */
export type DataMoveGuideEnd = 'moved' | 'old' | 'empty' | 'back'

export async function guideDataMove(ports: DataMoveGuidePorts): Promise<DataMoveGuideEnd> {
  let takeOrcaData = false
  if (ports.standing === 'orca-only') {
    ports.show(orcaView(ports.words))
    const answer = await ports.nextAct()
    if (answer !== 'take-orca') {
      return answer === 'start-empty' ? 'empty' : 'old'
    }
    takeOrcaData = true
  }
  let isAsked = ports.standing === 'check'
  for (;;) {
    const result = await oneTry(ports, { takeOrcaData, isAsked })
    if (result.end) {
      return result.end
    }
    ports.show(putOffView(ports.words, result.reason, result.detail, result.missing))
    if ((await ports.nextAct()) !== 'retry') {
      return 'old'
    }
    isAsked = true
  }
}

type Try =
  | { end: DataMoveGuideEnd }
  | { end?: undefined; reason: DataMovePutOffReason; detail: string | null; missing: number | null }

const putOff = (
  reason: DataMovePutOffReason,
  detail: string | null = null,
  missing: number | null = null
): Try => ({ reason, detail, missing })

async function oneTry(
  ports: DataMoveGuidePorts,
  { takeOrcaData, isAsked }: { takeOrcaData: boolean; isAsked: boolean }
): Promise<Try> {
  if (!isAsked) {
    const counted = await count(ports, takeOrcaData)
    if (counted) {
      return counted
    }
  }
  const terminals = ports.standing === 'check' ? 'none' : await ports.terminals()
  if (terminals !== 'none') {
    if (terminals === 'open') {
      ports.show(terminalsView(ports.words))
      if ((await ports.nextAct()) !== 'end-terminals') {
        return { end: 'old' }
      }
    }
    try {
      await ports.endTerminals()
    } catch (error) {
      return putOff('terminals-running', error instanceof Error ? error.message : null)
    }
  }
  return settle(ports, await move(ports, takeOrcaData))
}

/** Null when the owner says "start". */
async function count(ports: DataMoveGuidePorts, takeOrcaData: boolean): Promise<Try | null> {
  ports.show(countingView(ports.words))
  const running = ports.work({ work: 'count', takeOrcaData, onProgress: () => {} })
  const stopListening = ports.onAct((act) => {
    if (act === 'later') {
      running.later()
    }
  })
  const result = await running.result
  stopListening()
  if (result.kind !== 'counted') {
    return settle(ports, result)
  }
  const { count: found } = result
  if (!found.enough) {
    return putOff('no-space', null, found.needed - found.free)
  }
  ports.show(offerView(ports.words, found))
  return (await ports.nextAct()) === 'start' ? null : { end: 'old' }
}

/** To the earlier version, after the owner asked for it in Settings. */
export async function guideWayBack(
  ports: DataMoveGuidePorts,
  takeOutHooks: () => Promise<void>
): Promise<DataMoveGuideEnd> {
  for (;;) {
    ports.show(backOfferView(ports.words))
    if ((await ports.nextAct()) !== 'start') {
      return 'old'
    }
    if ((await ports.terminals()) !== 'none') {
      await ports.endTerminals().catch(() => {})
    }
    // The earlier version does not know the new entries and would add its own beside them.
    await takeOutHooks()
    const result = await move(ports, false, 'back')
    if (result.kind === 'back') {
      ports.show(backDoneView(ports.words))
      await ports.nextAct()
      return 'back'
    }
    const reason = result.kind === 'put-off' ? result.reason : 'failed'
    if (reason === 'later') {
      return 'old'
    }
    ports.show(
      backPutOffView(ports.words, reason, result.kind === 'put-off' ? result.detail : null)
    )
    if ((await ports.nextAct()) !== 'retry') {
      return 'old'
    }
  }
}

async function move(
  ports: DataMoveGuidePorts,
  takeOrcaData: boolean,
  work: 'move' | 'back' = 'move'
): Promise<DataMoveResult> {
  let latest: DataMoveProgress = { step: 'count', files: 0, totalFiles: 0, bytes: 0, totalBytes: 0 }
  let held = false
  const speed = measureSpeed(ports.now)
  const draw = (): void =>
    ports.show(workingView(ports.words, latest, { held, secondsLeft: speed(latest, held) }))
  const running = ports.work({
    work,
    takeOrcaData,
    onProgress: (progress) => {
      latest = progress
      draw()
    }
  })
  draw()
  const stopListening = ports.onAct((act) => {
    if (act === 'later') {
      running.later()
    } else if (act === 'hold' || act === 'go-on') {
      held = act === 'hold'
      if (held) {
        running.hold()
      } else {
        running.goOn()
      }
      draw()
    }
  })
  const result = await running.result
  stopListening()
  return result
}

async function settle(ports: DataMoveGuidePorts, result: DataMoveResult): Promise<Try> {
  if (result.kind === 'put-off') {
    return result.reason === 'later' ? { end: 'old' } : putOff(result.reason, result.detail)
  }
  if (result.kind !== 'outcome') {
    return putOff('failed')
  }
  if (result.outcome.kind === 'set-aside') {
    return putOff('failed', result.outcome.fault)
  }
  if (result.outcome.kind === 'moved') {
    ports.show(movedView(ports.words, result.outcome.report))
    await ports.nextAct(RESULT_STAYS_MS)
  }
  return { end: 'moved' }
}

/** Seconds left at the speed since the copying began, without the time it was held. */
function measureSpeed(now: () => number) {
  let begun: { at: number; bytes: number } | null = null
  let heldSince: number | null = null
  return (progress: DataMoveProgress, held: boolean): number | null => {
    if (progress.step !== 'copy') {
      return null
    }
    begun ??= { at: now(), bytes: progress.bytes }
    if (held) {
      heldSince ??= now()
      return null
    }
    if (heldSince !== null) {
      begun.at += now() - heldSince
      heldSince = null
    }
    const time = now() - begun.at
    const bytes = progress.bytes - begun.bytes
    return bytes > 0 && time > 0 && (bytes >= MEASURED_BYTES || time >= MEASURED_MS)
      ? ((progress.totalBytes - progress.bytes) / bytes) * (time / 1000)
      : null
  }
}
