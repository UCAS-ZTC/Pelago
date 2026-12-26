// Plain-Node registry tracking active Pelago Direct turns for awake leases (W0-02) and update-quit recovery (W0-04).
import { acquireInProcessAwakeLease } from '../power/in-process-awake-leases'

export type ActivePelagoDirectTurnInfo = {
  sessionId: string
  turnId: string
  workspaceId: string | null
  title: string | null
  promptPreview: string | null
  botId: string | null
  startedAt: number
  manuallyAborted: boolean
  interruptedByUpdate: boolean
}

export type UpdateQuitInterruptedDirectRecord = {
  sessionId: string
  turnId: string
  workspaceId: string | null
  title: string | null
  promptPreview: string | null
  botId: string | null
  startedAt: number
  interruptedAt: number
  interruptedByUpdate: true
}

const activeTurns = new Map<string, ActivePelagoDirectTurnInfo>()

function compactPromptPreview(text: string | undefined): string | null {
  const firstLine = text?.trim().split(/\r?\n/, 1)[0]?.trim() ?? ''
  if (!firstLine) {
    return null
  }
  return firstLine.length > 160 ? `${firstLine.slice(0, 159)}…` : firstLine
}

/** Registers a live Pelago Direct turn, acquires its in-process awake lease, and returns an idempotent release fn. */
export function registerActivePelagoDirectTurn(input: {
  sessionId: string
  turnId: string
  workspaceId: string | null
  title?: string | null
  promptText?: string
  botId?: string | null
  startedAt: number
}): () => void {
  const entry: ActivePelagoDirectTurnInfo = {
    sessionId: input.sessionId,
    turnId: input.turnId,
    workspaceId: input.workspaceId,
    title: input.title?.trim() || null,
    promptPreview: compactPromptPreview(input.promptText),
    botId: input.botId ?? null,
    startedAt: input.startedAt,
    manuallyAborted: false,
    interruptedByUpdate: false
  }
  activeTurns.set(input.sessionId, entry)
  const releaseAwakeLease = acquireInProcessAwakeLease(
    `pelago-direct:${input.sessionId}:${input.turnId}`,
    'pelago-direct'
  )
  let released = false
  return () => {
    if (released) {
      return
    }
    released = true
    if (activeTurns.get(input.sessionId) === entry) {
      activeTurns.delete(input.sessionId)
    }
    releaseAwakeLease()
  }
}

/** Marks an active Direct turn as manually aborted by the user so update-quit recovery never resumes it. */
export function markPelagoDirectTurnManuallyAborted(sessionId: string, turnId?: string): void {
  const entry = activeTurns.get(sessionId)
  if (!entry || (turnId !== undefined && entry.turnId !== turnId)) {
    return
  }
  entry.manuallyAborted = true
}

/**
 * Atomically marks all currently running, non-user-cancelled Pelago Direct turns as interrupted by an app update
 * and returns their metadata snapshot anchored at `interruptedAt`.
 */
export function markActivePelagoDirectTurnsInterruptedByUpdate(
  interruptedAt: number
): UpdateQuitInterruptedDirectRecord[] {
  const out: UpdateQuitInterruptedDirectRecord[] = []
  for (const entry of activeTurns.values()) {
    if (entry.manuallyAborted) {
      continue
    }
    entry.interruptedByUpdate = true
    out.push({
      sessionId: entry.sessionId,
      turnId: entry.turnId,
      workspaceId: entry.workspaceId,
      title: entry.title,
      promptPreview: entry.promptPreview,
      botId: entry.botId,
      startedAt: entry.startedAt,
      interruptedAt,
      interruptedByUpdate: true
    })
  }
  return out
}

export function isPelagoDirectTurnInterruptedByUpdate(sessionId: string, turnId?: string): boolean {
  const entry = activeTurns.get(sessionId)
  if (!entry || (turnId !== undefined && entry.turnId !== turnId)) {
    return false
  }
  return entry.interruptedByUpdate && !entry.manuallyAborted
}

export function listActivePelagoDirectTurns(): ActivePelagoDirectTurnInfo[] {
  return [...activeTurns.values()]
}

export function _resetActivePelagoDirectTurnsForTests(): void {
  activeTurns.clear()
}
