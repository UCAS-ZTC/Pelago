// What is kept of one company tool, and what follows from it.
import * as z from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  PELAGO_COMPANY_TOOL_PROBLEMS,
  type PelagoCompanyToolState
} from '../../../shared/ztc-bots/pelago-company-tool'

const DAYS = 7
export const DAY_MS = 24 * 60 * 60_000
const REST_AFTER_MS = DAYS * DAY_MS
const MAX_WAITING = 20

/** A chat that asked the owner to sign in to the tool and goes on when they have. */
export type ToolSignInWaiter = { botId: string; sessionId: string }

export const ToolRecordSchema = lazyZodSchema(() =>
  z.object({
    ok: z.boolean().nullable(),
    problem: z.enum(PELAGO_COMPANY_TOOL_PROBLEMS).nullable(),
    detail: z.string().nullable(),
    checkedAt: z.number().nullable(),
    lastUse: z.object({ at: z.number(), employee: z.string(), ok: z.boolean() }).nullable(),
    uses: z.record(z.string(), z.number()),
    addedBy: z.object({ botId: z.string(), name: z.string() }).nullable(),
    addedAt: z.number().nullable(),
    // Files of earlier versions lack these.
    okAt: z.number().nullable().default(null),
    failingSince: z.number().nullable().default(null),
    /** How long its program took at its last start, until it was there or had failed. */
    startMs: z.number().nullable().default(null),
    waiting: z.array(z.object({ botId: z.string(), sessionId: z.string() })).default([])
  })
)
export type ToolRecord = z.infer<typeof ToolRecordSchema>

export const emptyToolRecord = (): ToolRecord => ({
  ok: null, problem: null, detail: null, checkedAt: null, lastUse: null, uses: {}, addedBy: null, addedAt: null,
  okAt: null, failingSince: null, startMs: null, waiting: []
})

export function readToolRecord(value: unknown): ToolRecord | null {
  const record = ToolRecordSchema.safeParse(value).data
  if (record?.ok === false) {
    // An earlier version did not write down since when; its last failure is the earliest that is known.
    record.failingSince ??= record.checkedAt
  }
  return record ?? null
}

export const stateOfRecord = (record: ToolRecord): Extract<PelagoCompanyToolState, 'works' | 'fails' | 'not_tried'> =>
  record.ok === null ? 'not_tried' : record.ok ? 'works' : 'fails'

/** Nobody reached it for a week and nobody wanted it: it is asked once a day, not at every turn. */
export function isResting({ ok, failingSince, lastUse }: ToolRecord, now: number): boolean {
  const weekAgo = now - REST_AFTER_MS
  return ok === false && failingSince !== null && failingSince <= weekAgo && (lastUse === null || lastUse.at <= weekAgo)
}

export const withWaiter = (waiting: ToolRecord['waiting'], waiter: ToolSignInWaiter): ToolRecord['waiting'] =>
  [...waiting.filter(({ sessionId }) => sessionId !== waiter.sessionId), waiter].slice(-MAX_WAITING)

export const dayOf = (at: number): string => {
  const date = new Date(at)
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-')
}

export const recentDays = (now: number): Set<string> => {
  const days = Array.from({ length: DAYS }, (_unused, back) => {
    const date = new Date(now)
    date.setDate(date.getDate() - back)
    return dayOf(date.getTime())
  })
  return new Set(days)
}
