// Stopping a matter: one task with everything that belongs to it. What was stopped, what still runs, what cannot be taken back.
import type { PelagoDelegationRecord, PelagoDelegationStatus } from './pelago-delegation-contract'

/** Work that still goes on, or waits for somebody to let it go on. */
export const OPEN_TASK_STATUSES: readonly PelagoDelegationStatus[] = [
  'assigned',
  'in_progress',
  'rejected',
  'stalled',
  'escalated'
]

export type MatterStopItemKind =
  | 'task'
  | 'workflow'
  | 'sheet'
  | 'question'
  | 'request'
  | 'reminder'
  | 'subtask'

export type MatterStopItem = {
  kind: MatterStopItemKind
  id: string
  title: string
  /** The employee it belongs to, by name. */
  who?: string
}

/** Something already done outside the company or on a server, as the audit records tell it. */
export type MatterOutsideEffect = {
  kind: 'sent' | 'published' | 'paid' | 'server' | 'service'
  /** Where to or what: a server's name, a site, a repository. */
  target: string
  who?: string
  at: number
}

export type MatterStopPreview = {
  delegationId: string
  title: string
  /** What will stop besides the task itself. */
  below: MatterStopItem[]
  cannotTakeBack: MatterOutsideEffect[]
}

export type MatterStopResult = {
  delegationId: string
  title: string
  stopped: MatterStopItem[]
  /** Handed in before the stop: closed, with its report and files kept. */
  kept: MatterStopItem[]
  /** Could not be stopped, or could not be read; by name. */
  stillRunning: MatterStopItem[]
  cannotTakeBack: MatterOutsideEffect[]
}

/** What becomes of the open parts of a task that is accepted. */
export const OPEN_PARTS_CHOICES = ['stop', 'keep'] as const
export type OpenPartsChoice = (typeof OPEN_PARTS_CHOICES)[number]

/** The host refuses a yes that does not say what becomes of the open parts, and sends them along. */
export const DELEGATION_OPEN_PARTS_CODE = 'delegation_open_parts'
export type DelegationOpenPartsData = {
  code: typeof DELEGATION_OPEN_PARTS_CODE
  delegationId: string
  parts: MatterStopItem[]
}

export const MAX_SHOWN_PARTS = 5

/** In a task's `resultJson`: a stop that began, and whether it is through. A restart finishes one that is not. */
export const MATTER_STOP_KEY = 'matterStop'
export type MatterStopMark = {
  at: number
  /** The task itself goes on or is accepted; only what is below it stops. */
  belowOnly?: true
  /** Its reminders stay, as when all automatic runs are stopped. */
  keepsReminders?: true
  byBotId: string | null
  done: boolean
}

/** In a handed-in task's `resultJson`: its own parts that were open then; kept up to date as they settle. */
export const OPEN_PARTS_KEY = 'openParts'

/** In the `resultJson` of an accepted or stopped task: how it stood before, and since when. Its times are overwritten. */
export const STOOD_BEFORE_KEY = 'stoodBefore'
const STOOD = ['submitted', 'failed', 'escalated', 'stalled'] as const
export type StoodBefore = { status: (typeof STOOD)[number]; at: number }

function parsed(resultJson: string | null | undefined): Record<string, unknown> {
  if (!resultJson) {
    return {}
  }
  try {
    const value: unknown = JSON.parse(resultJson)
    return value && typeof value === 'object' && !Array.isArray(value)
      ? { ...(value as Record<string, unknown>) }
      : {}
  } catch {
    return {}
  }
}

export function withResultField(
  resultJson: string | null | undefined,
  key: string,
  value: unknown
): string {
  return JSON.stringify({ ...parsed(resultJson), [key]: value })
}

/** What is written with the end of a task; the same as given when it was still worked on. */
export function withStoodBefore(
  resultJson: string | null,
  task: Pick<PelagoDelegationRecord, 'status' | 'settledAt' | 'stallNotifiedAt' | 'updatedAt'>
): string | null {
  const status = STOOD.find((entry) => entry === task.status)
  return status
    ? withResultField(resultJson, STOOD_BEFORE_KEY, {
        status,
        at: (status === 'stalled' ? task.stallNotifiedAt : task.settledAt) ?? task.updatedAt
      } satisfies StoodBefore)
    : resultJson
}

export function stoodBeforeOf(task: Pick<PelagoDelegationRecord, 'resultJson'>): StoodBefore | null {
  const found = task.resultJson?.includes(STOOD_BEFORE_KEY) ? parsed(task.resultJson)[STOOD_BEFORE_KEY] : null
  if (!found || typeof found !== 'object' || !('at' in found) || typeof found.at !== 'number' || !('status' in found)) {
    return null
  }
  const status = STOOD.find((entry) => entry === found.status)
  return status ? { status, at: found.at } : null
}

export function matterStopMarkOf(
  task: Pick<PelagoDelegationRecord, 'resultJson'>
): MatterStopMark | null {
  const mark = task.resultJson?.includes(MATTER_STOP_KEY)
    ? parsed(task.resultJson)[MATTER_STOP_KEY]
    : null
  if (!mark || typeof mark !== 'object' || !('at' in mark) || typeof mark.at !== 'number') {
    return null
  }
  return {
    at: mark.at,
    byBotId: 'byBotId' in mark && typeof mark.byBotId === 'string' ? mark.byBotId : null,
    done: 'done' in mark && mark.done === true,
    ...('belowOnly' in mark && mark.belowOnly === true ? { belowOnly: true as const } : {}),
    ...('keepsReminders' in mark && mark.keepsReminders === true ? { keepsReminders: true as const } : {})
  }
}

/** The parts that were open when this task was handed in and still are. */
export function openPartsOf(resultJson: string | null | undefined): MatterStopItem[] {
  const list = resultJson?.includes(OPEN_PARTS_KEY) ? parsed(resultJson)[OPEN_PARTS_KEY] : null
  return Array.isArray(list)
    ? list.flatMap((entry: unknown): MatterStopItem[] => {
        if (!entry || typeof entry !== 'object' || !('id' in entry) || !('title' in entry)) {
          return []
        }
        const who = 'who' in entry && typeof entry.who === 'string' ? { who: entry.who } : {}
        return [{ kind: 'task', id: String(entry.id), title: String(entry.title), ...who }]
      })
    : []
}
