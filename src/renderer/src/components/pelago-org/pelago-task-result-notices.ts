// Tells the owner once that a task they gave was handed in: in the window, unless Windows already said that the
// employee's chat ended.
import { BoundedMap } from '../../../../shared/collections/bounded-map'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { isOrcaWindowForegroundFocused } from '@/attention/orca-window-foreground-focus'

export type HandedInTask = {
  delegationId: string
  /** The employee's chat about it. */
  sessionId: string | null
  handedInAt: number
}

/** A report often comes a little before the end of the turn that wrote it. */
const SAME_NEWS_MS = 3 * 60_000

const newestSeen = new Map<ExecutionHostId, number>()
const toldByWindows = new BoundedMap<string, number>({ maxEntries: 200 })
const shownHere = new BoundedMap<string, number>({ maxEntries: 200 })
let heldBack: { task: HandedInTask; show: () => void }[] = []

export function noteChatEndToldByWindows(sessionId: string, now = Date.now()): void {
  toldByWindows.set(sessionId, now)
}

/** The other order: the window said it first, so a Windows notice of the same chat's end adds nothing. */
export function wasChatEndShownInWindow(sessionId: string, now = Date.now()): boolean {
  return now - (shownHere.get(sessionId) ?? -Infinity) < SAME_NEWS_MS
}

function wasTold({ sessionId, handedInAt }: HandedInTask): boolean {
  return (
    sessionId !== null && (toldByWindows.get(sessionId) ?? -Infinity) > handedInAt - SAME_NEWS_MS
  )
}

function present(entry: { task: HandedInTask; show: () => void }): void {
  if (wasTold(entry.task)) {
    return
  }
  if (entry.task.sessionId) {
    shownHere.set(entry.task.sessionId, Date.now())
  }
  entry.show()
}

/** `tasks`: what the host says was handed in to the owner. The first answer is where the news starts. */
export function syncTaskResultNotices<T extends HandedInTask>(
  hostId: ExecutionHostId,
  tasks: readonly T[],
  show: (task: T) => void
): void {
  const before = newestSeen.get(hostId)
  newestSeen.set(hostId, Math.max(before ?? 0, ...tasks.map((task) => task.handedInAt)))
  if (before === undefined) {
    return
  }
  for (const task of tasks.filter((entry) => entry.handedInAt > before)) {
    const entry = { task, show: () => show(task) }
    if (isOrcaWindowForegroundFocused()) {
      present(entry)
    } else {
      heldBack.push(entry)
    }
  }
}

/** The owner is back at the window: what Windows did not tell meanwhile is told now. */
export function showHeldTaskResultNotices(): void {
  const waiting = heldBack
  heldBack = []
  waiting.forEach(present)
}

export function resetTaskResultNoticesForTests(): void {
  newestSeen.clear()
  toldByWindows.clear()
  shownHere.clear()
  heldBack = []
}
