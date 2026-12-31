// Pure matching and preview helpers for colleague-reply thread pairing.
import type { ParsedColleagueReply } from '../../../../../../shared/ztc-bots/pelago-colleague-reply-parse'
import type { LegacyToolDispatchHint } from './native-chat-colleague-message-facts'

const LEGACY_MATCH_WINDOW_MS = 24 * 3_600_000
const ORIGIN_PREVIEW_CODEPOINTS = 30

export type LegacyMatchTurnView = Readonly<{
  turnKey: string
  clearEpoch: number
  disallowedOrigin: boolean
  firstTimestamp: number | null
  lastTimestamp: number | null
  lastProseText: string
  openerText: string
  asks: readonly { title: string }[]
  legacyDispatches: readonly LegacyToolDispatchHint[]
  hasReplyLink: boolean
}>

function norm(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase()
}

export function buildColleagueOriginPreview(turn: LegacyMatchTurnView): string {
  const source = turn.lastProseText || turn.asks[0]?.title || turn.openerText || ''
  const singleLine = source
    .replace(/[*_`#>[\]]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const chars = [...singleLine]
  if (chars.length <= ORIGIN_PREVIEW_CODEPOINTS) {
    return singleLine
  }
  return `${chars.slice(0, ORIGIN_PREVIEW_CODEPOINTS).join('').trimEnd()}\u2026`
}

function namesMatch(
  target: string | null,
  colleagueName: string,
  botNameById?: ReadonlyMap<string, string>
): boolean {
  const want = norm(colleagueName)
  const raw = norm(target)
  if (!want || !raw) {
    return false
  }
  if (raw === want) {
    return true
  }
  const resolved = target ? norm(botNameById?.get(target)) : ''
  return resolved.length > 0 && resolved === want
}

function titlesMatch(candidateTitle: string | null, replyTitle: string): boolean {
  const a = norm(candidateTitle)
  const b = norm(replyTitle)
  return a.length > 0 && b.length > 0 && (a === b || a.includes(b) || b.includes(a))
}

function withinLegacyWindow(origin: LegacyMatchTurnView, replyTimestamp: number | null): boolean {
  if (replyTimestamp === null || origin.firstTimestamp === null) {
    return true
  }
  const last = origin.lastTimestamp ?? origin.firstTimestamp
  return replyTimestamp >= origin.firstTimestamp && replyTimestamp - last <= LEGACY_MATCH_WINDOW_MS
}

/** Strict legacy pairing without `pelago-colleague-ask.v1`: returns a turn ONLY when unambiguous. */
export function resolveLegacyOriginTurn<T extends LegacyMatchTurnView>(
  candidates: readonly T[],
  reply: ParsedColleagueReply,
  replyTimestamp: number | null,
  botNameById?: ReadonlyMap<string, string>
): T | null {
  const eligible = candidates.filter(
    (turn) => !turn.disallowedOrigin && !turn.hasReplyLink && withinLegacyWindow(turn, replyTimestamp)
  )
  if (eligible.length === 0) {
    return null
  }
  const wantTitle = reply.taskTitle || reply.subject
  const withDispatchAndTitle = eligible.filter((turn) =>
    turn.legacyDispatches.some(
      (d) =>
        namesMatch(d.target, reply.colleagueName, botNameById) && titlesMatch(d.title, wantTitle)
    )
  )
  if (withDispatchAndTitle.length === 1) {
    return withDispatchAndTitle[0]!
  }
  if (withDispatchAndTitle.length > 1) {
    return null
  }
  const withDispatchTarget = eligible.filter((turn) =>
    turn.legacyDispatches.some((d) => namesMatch(d.target, reply.colleagueName, botNameById))
  )
  if (withDispatchTarget.length === 1) {
    return withDispatchTarget[0]!
  }
  if (withDispatchTarget.length > 1) {
    return null
  }
  const name = reply.colleagueName.trim()
  if (name.length >= 2) {
    const withProseName = eligible.filter((turn) =>
      `${turn.lastProseText}\n${turn.openerText}`.includes(name)
    )
    if (withProseName.length === 1) {
      return withProseName[0]!
    }
  }
  return null
}
