// Pure matching, merge eligibility, and preview helpers for colleague-reply thread pairing.
import type { ParsedColleagueReply } from '../../../../../../shared/ztc-bots/pelago-colleague-reply-parse'
import type { LegacyToolDispatchHint } from './native-chat-colleague-message-facts'
import type {
  ColleagueThreadState,
  IndexedAskRecord,
  IndexedTurnEntry
} from './native-chat-colleague-thread-state'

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

/** Walks inline-merged links back to the root surviving origin turn so chained asks never anchor on a merged turn. */
export function resolveRootOriginTurnKey(state: ColleagueThreadState, turnKey: string): string {
  let current = turnKey
  const visited = new Set<string>()
  while (!visited.has(current)) {
    visited.add(current)
    const parent = state.inlineMerged.get(current)
    if (!parent) {
      break
    }
    current = parent
  }
  return current
}

/** Demotes a previously inline-merged colleague turn if a human steer later lands inside it. */
export function demoteInlineMergedTurn(state: ColleagueThreadState, turnKey: string): void {
  const originKey = state.inlineMerged.get(turnKey)
  if (!originKey) {
    return
  }
  state.inlineMerged.delete(turnKey)
  const list = state.quotesByOrigin.get(originKey)
  if (list) {
    for (let i = 0; i < list.length; i += 1) {
      if (list[i]!.replyTurnKey === turnKey && list[i]!.inline) {
        list[i] = { ...list[i]!, inline: false }
      }
    }
  }
  const turn = state.turnsByKey.get(turnKey)
  const origin = state.turnsByKey.get(originKey)
  if (turn?.openedByColleagueReply && origin) {
    state.detached.set(turnKey, {
      originTurnKey: origin.turnKey,
      originMessageId: origin.lastProseMessageId ?? origin.turnKey,
      preview: buildColleagueOriginPreview(origin)
    })
  }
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

/** Strict legacy pairing without `pelago-colleague-ask.v1` or explicit id match:
 *  returns a turn ONLY when an explicit dispatch record matches BOTH colleague and title unambiguously. */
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
  if (!wantTitle.trim()) {
    return null
  }
  const withDispatchAndTitle = eligible.filter((turn) =>
    turn.legacyDispatches.some(
      (d) =>
        namesMatch(d.target, reply.colleagueName, botNameById) && titlesMatch(d.title, wantTitle)
    )
  )
  return withDispatchAndTitle.length === 1 ? withDispatchAndTitle[0]! : null
}

export function resolveColleagueReplyOrigin(
  state: ColleagueThreadState,
  reply: ParsedColleagueReply,
  replyTurnKey: string,
  replyTimestamp: number | null,
  botNameById?: ReadonlyMap<string, string>
): { originTurn: IndexedTurnEntry; matchedAsk?: IndexedAskRecord } | null {
  for (const candidateId of [reply.refId, reply.secondaryRefId]) {
    if (!candidateId) {
      continue
    }
    const ask = state.askByRefId.get(candidateId)
    if (ask && ask.clearEpoch === state.clearEpoch) {
      const originKey =
        ask.originTurnKey === replyTurnKey
          ? replyTurnKey
          : resolveRootOriginTurnKey(state, ask.originTurnKey)
      const originTurn = state.turnsByKey.get(originKey)
      if (originTurn && !originTurn.disallowedOrigin) {
        return { originTurn, matchedAsk: ask }
      }
    }
  }
  for (const candidateId of [reply.refId, reply.secondaryRefId]) {
    if (!candidateId) {
      continue
    }
    const hit = state.legacyRefIdToTurn.get(candidateId)
    if (hit && hit.clearEpoch === state.clearEpoch) {
      const originKey =
        hit.turnKey === replyTurnKey ? replyTurnKey : resolveRootOriginTurnKey(state, hit.turnKey)
      const originTurn = state.turnsByKey.get(originKey)
      if (originTurn && !originTurn.disallowedOrigin) {
        return { originTurn }
      }
    }
  }
  if (reply.refId) {
    const priorKey = state.consumedLegacyTurnByRef.get(reply.refId)
    const resolvedKey = priorKey
      ? priorKey === replyTurnKey
        ? replyTurnKey
        : resolveRootOriginTurnKey(state, priorKey)
      : undefined
    const prior = resolvedKey ? state.turnsByKey.get(resolvedKey) : undefined
    if (prior && prior.clearEpoch === state.clearEpoch && !prior.disallowedOrigin) {
      return { originTurn: prior }
    }
  }
  const candidates: IndexedTurnEntry[] = []
  for (const key of state.turnOrderList) {
    const turn = state.turnsByKey.get(key)
    if (turn && turn.clearEpoch === state.clearEpoch) {
      candidates.push(turn)
    }
    if (key === replyTurnKey) {
      break
    }
  }
  const legacy = resolveLegacyOriginTurn(candidates, reply, replyTimestamp, botNameById)
  if (!legacy) {
    return null
  }
  const originKey =
    legacy.turnKey === replyTurnKey ? replyTurnKey : resolveRootOriginTurnKey(state, legacy.turnKey)
  const originTurn = state.turnsByKey.get(originKey)
  return originTurn && !originTurn.disallowedOrigin ? { originTurn } : null
}

/** Only a turn opened solely by a colleague reply (never an owner/scheduled/other turn) may merge inline. */
export function canInlineMergeColleagueTurn(
  state: ColleagueThreadState,
  origin: IndexedTurnEntry,
  reply: IndexedTurnEntry,
  replyMessageId: string
): boolean {
  if (
    origin.turnKey === reply.turnKey ||
    !reply.openedByColleagueReply ||
    reply.hasNonColleagueUserMessage
  ) {
    return false
  }
  if (
    reply.openerMessageId !== replyMessageId &&
    state.inlineMerged.get(reply.turnKey) !== origin.turnKey
  ) {
    return false
  }
  for (let i = origin.order + 1; i < reply.order; i += 1) {
    const betweenKey = state.turnOrderList[i]
    if (betweenKey && state.inlineMerged.get(betweenKey) !== origin.turnKey) {
      return false
    }
  }
  return true
}
