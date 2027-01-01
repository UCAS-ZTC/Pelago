// What the window asks the host about tasks that wait for the owner, and about single tasks by id.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { PelagoDelegationRecord, PelagoDelegationStatus } from './pelago-delegation-contract'

/** The window's state of the company holds no more tasks than these; with fewer, it holds them all. */
export const ORG_STATE_NEWEST_TASKS = 100
export const OWNER_WAITING_MAX_ROWS = 2_000
export const OWNER_WAITING_MAX_HIDDEN = 500
export const DELEGATION_STATES_MAX_IDS = 200
/** Open requests are read newest first, so a small limit hid exactly the longest waiting ones. */
export const MAX_OWNER_PROPOSALS = 1_000

const DelegationId = lazyZodSchema(() => z.string().min(1).max(64))

export const PelagoOwnerWaitingParams = lazyZodSchema(() =>
  z.strictObject({
    stuckLimit: z.number().int().min(0).max(OWNER_WAITING_MAX_ROWS),
    resultLimit: z.number().int().min(0).max(OWNER_WAITING_MAX_ROWS),
    /** Results the owner marked as read; trouble with the same task still counts. */
    settledIds: z.array(DelegationId).max(OWNER_WAITING_MAX_HIDDEN).optional(),
    snoozed: z
      .array(z.strictObject({ id: DelegationId, until: z.number() }))
      .max(OWNER_WAITING_MAX_HIDDEN)
      .optional()
  })
)

export const PelagoDelegationStatesParams = lazyZodSchema(() =>
  z.strictObject({ ids: z.array(DelegationId).min(1).max(DELEGATION_STATES_MAX_IDS) })
)

export const PelagoDelegationGetParams = lazyZodSchema(() =>
  z.strictObject({ delegationId: DelegationId })
)

/** The counts cover every waiting task; the lists hold the first rows in the order the owner sees them. */
export type PelagoOwnerWaiting = {
  /** Failed, escalated or stalled, longest waiting first. */
  stuck: PelagoDelegationRecord[]
  stuckCount: number
  /** Handed in, newest first. */
  results: PelagoDelegationRecord[]
  resultCount: number
  /** Patrols that report "nothing to do"; they ask nothing of the owner. */
  quiet: PelagoDelegationRecord[]
  /** When a task starts to wait for the owner, or stops being put off, although nothing is written then. */
  nextAt: number | null
}

/** All tasks the host knows of one employee in one state, added up; canceled ones are left out. */
export type PelagoTaskTally = {
  assigneeBotId: string
  status: PelagoDelegationStatus
  /** Given by the owner, not by an employee. */
  fromOwner: boolean
  tasks: number
  /** Of these, how many were cut off by the end of the app and wait for the owner to have them resumed. */
  toResume?: number
  reworks: number
  /** Accepted tasks whose time from start to end is known, and those times together. */
  timedTasks: number
  timedMs: number
}

export type PelagoDelegationState = { delegationId: string; status: PelagoDelegationStatus }
