// The message about a change: its id, and whether the turn of a chat has read it.
import { createHash } from 'node:crypto'
import { AGENT_SESSION_MAX_NEW_OPERATION_AGE_MS } from '../../../shared/agent-session/lifecycle/operations/agent-session-host-authority'
import type { PartVersion } from './pelago-agreement-queries'
import { versionMark } from './pelago-change-prompts'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import type { PelagoOrgRemote } from './pelago-org-ops'

const hex16 = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16)
/** Messages about a change have a name of their own, so a newer one can take the place of one nobody read yet. */
export const changeKey = (delegationId: string): string => `change:${delegationId}`

/** The same message has the same id after a restart; the chat takes an id only while its time is recent. */
export function changeMessageId(key: string, what: string, at: number, now: number): string {
  const time = at <= now && now - at < AGENT_SESSION_MAX_NEW_OPERATION_AGE_MS / 2 ? at : now
  return `${String(time).padStart(13, '0')}-${hex16(key)}${hex16(`${key}:${what}`)}`
}

export const isBeingAsked = ({ check }: Pick<PartVersion, 'check'>): boolean => check === 'due' || check === 'sent'

/** Whether the turn of this chat knows the newest version it was sent. Without a readable record it gets the benefit of
 *  the doubt. */
export async function hasReadChange(
  deps: Pick<PelagoSupervisorDeps, 'readChatTurn'>,
  part: PartVersion,
  sessionId: string | null,
  turnId?: string
): Promise<boolean> {
  const turn = sessionId && part.before !== part.given ? ((await deps.readChatTurn?.(sessionId, turnId)) ?? null) : null
  return (
    turn === null ||
    turn.startedAt === null ||
    turn.startedAt >= part.givenAt ||
    turn.told.some((text) => text.includes(versionMark(part.given)))
  )
}

/** The parts that are being asked about a change. Whatever goes wrong here stops no result on its way. */
export async function partsAsked(store: Pick<PelagoOrgRemote, 'listOpenParts'>): Promise<ReadonlySet<string>> {
  try {
    return new Set((await store.listOpenParts()).filter(isBeingAsked).map(({ delegationId }) => delegationId))
  } catch (error) {
    console.warn('[pelago-org] could not read which parts a change may touch', error)
    return new Set()
  }
}

/** A change that is saved and goes out when the turn that passes it on ends. */
export type GatheredChange = {
  sessionId: string
  /** The same chat under the name it is compared by. */
  chat: string
  /** The first task of the matter. */
  matterId: string
  version: number
  /** All parts of it: none is asked before, nor one that is handed in meanwhile. */
  partIds: readonly string[]
  /** When it was last added to. */
  at: number
}

const gathered = new WeakMap<PelagoSupervisorDeps, Map<string, GatheredChange>>()

/** By chat and matter. Nothing is lost with it: a restart sends from what is saved with the parts. */
export function gatheredChanges(deps: PelagoSupervisorDeps): Map<string, GatheredChange> {
  const known = gathered.get(deps) ?? new Map<string, GatheredChange>()
  gathered.set(deps, known)
  return known
}
