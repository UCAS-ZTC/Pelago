// A model that cannot find something out sometimes asks for the same one or two things again and again, for as long
// as it is let. Nobody sees it, and the work it was given never comes back. The answers of a turn are remembered by
// what was asked; one repeat too many is turned down with the way out.
import { BoundedMap } from '../../shared/collections/bounded-map'
import { activeTurnOfSession } from './pelago-direct-turn-external-reads'

/** So many looks in a row at no more than two different things. */
const MAX_IN_A_ROW = 8
const LOOKS = new Set(['read_file', 'list_files', 'grep', 'web_fetch', 'web_search', 'verify_presentation', 'run_shell'])
/** Asking again is the point of these: they wait for something that goes on elsewhere. */
const WAITS_RE =
  /(?:^|[;&|\s])(?:sleep|start-sleep|timeout|wait-\w+|tail)\s|\b(?:pipeline|run|delegation|automations)\s+(?:status|runs|list|watch|view)\b/i

const recent = new BoundedMap<string, { turn: string; keys: string[] }>({ maxEntries: 512 })

export const REPEAT_REFUSAL =
  'This was not run: you have asked for the same thing again and again in this turn, and the answer stays the same. Do not ask for it once more. Go on with what you know, hand in the work, and say plainly what you could not check.'

/** Counts one step of a chat's running turn; true when it is the repeat to turn down. A change of anything, or a
 *  wait, starts the count anew. */
export function isOneRepeatTooMany(
  sessionId: string,
  tool: string,
  args: Record<string, unknown>
): boolean {
  if (!LOOKS.has(tool) || (tool === 'run_shell' && WAITS_RE.test(String(args.command ?? '')))) {
    recent.delete(sessionId)
    return false
  }
  const turn = activeTurnOfSession(sessionId)
  const last = recent.get(sessionId)
  const keys = [
    ...(last?.turn === turn ? last.keys : []),
    `${tool} ${JSON.stringify(args)}`.slice(0, 4_000)
  ].slice(-MAX_IN_A_ROW)
  recent.set(sessionId, { turn, keys })
  return keys.length === MAX_IN_A_ROW && new Set(keys).size <= 2
}

/** The same as the answer of the permission check, ahead of it; null when it is no such repeat. */
export function repeatVerdict(
  sessionId: string,
  tool: string,
  args: Record<string, unknown>
): { decision: 'deny'; reason: string } | null {
  return isOneRepeatTooMany(sessionId, tool, args) ? { decision: 'deny', reason: REPEAT_REFUSAL } : null
}
