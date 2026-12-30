// In-memory per-session/per-turn taint tracker for external web pages, emails, and open-world/web/mail MCP tools.
// After an employee (or any of its sub-agents) reads untrusted external content in a turn,
// standing `kind: 'work'` permissions pause for the rest of that turn and fall back to per-matter asks.
import { BoundedMap } from '../../shared/collections/bounded-map'
import { isPelagoControlledBrowserToolName } from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import { mainSessionOf } from '../bots/pelago-model-routing/pelago-model-subrun-slots'
import { parseGovernedTokens } from './pelago-direct-command-tokenizer'
import { commandInvokesGh } from './pelago-direct-gh-read'
import { commandInvokesPublicWebClient } from './pelago-direct-public-web-shell'
import { mcpToolReadsExternalContent } from './pelago-direct-mcp-readonly'
import type { PelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { isWebPageRead } from './pelago-direct-web-page-read'

const MAX_TRACKED_SESSIONS = 512
/** Marker for a taint propagated before a session recorded its active turn id. */
const UNBOUND_TAINT = '__pending_turn__'

const activeTurnBySession = new BoundedMap<string, string>({ maxEntries: MAX_TRACKED_SESSIONS })
const taintedTurnBySession = new BoundedMap<string, string>({ maxEntries: MAX_TRACKED_SESSIONS })
const pendingNextTurnTaintBySession = new BoundedMap<string, boolean>({
  maxEntries: MAX_TRACKED_SESSIONS
})
const delegationExternalReads = new BoundedMap<string, boolean>({
  maxEntries: MAX_TRACKED_SESSIONS
})

function turnKeyOf(sessionId: string, explicitTurnId?: string | null): string {
  const trimmed = explicitTurnId?.trim()
  return trimmed || activeTurnBySession.get(sessionId) || 'default'
}

/** Returns the active turn key currently recorded for `sessionId`. */
export function activeTurnOfSession(sessionId: string): string {
  return turnKeyOf(sessionId)
}

/** Returns the exact recorded turn id for `sessionId`, or `null` if none has been noted yet. */
export function currentRecordedTurnOfSession(sessionId: string): string | null {
  if (!sessionId) {
    return null
  }
  return activeTurnBySession.get(sessionId) ?? null
}

/** Records the live turn id of `sessionId`, binding any pending wake taint or clearing an earlier turn's taint. */
export function noteSessionTurn(sessionId: string, turnId: string | null | undefined): void {
  const trimmed = turnId?.trim()
  if (!sessionId || !trimmed) {
    return
  }
  const previous = activeTurnBySession.get(sessionId)
  activeTurnBySession.set(sessionId, trimmed)
  if (previous !== trimmed && pendingNextTurnTaintBySession.delete(sessionId)) {
    taintedTurnBySession.set(sessionId, trimmed)
    return
  }
  const tainted = taintedTurnBySession.get(sessionId)
  if (previous === undefined && tainted === UNBOUND_TAINT) {
    taintedTurnBySession.set(sessionId, trimmed)
    return
  }
  if (previous !== trimmed && tainted !== trimmed) {
    taintedTurnBySession.delete(sessionId)
  }
}

/**
 * Carries external-content taint into the turn woken on `sessionId`.
 * When `priorTurnId` is passed and `sessionId` already advanced to a newer turn synchronously
 * during wake dispatch, taints that new turn directly; otherwise binds taint onto the next turn.
 */
export function markNextTurnReadExternalContent(
  sessionId: string,
  options?: { priorTurnId?: string | null }
): void {
  const trimmed = sessionId?.trim()
  if (!trimmed) {
    return
  }
  const current = activeTurnBySession.get(trimmed)
  if (options && 'priorTurnId' in options && current !== undefined && current !== options.priorTurnId) {
    taintedTurnBySession.set(trimmed, current)
    return
  }
  pendingNextTurnTaintBySession.set(trimmed, true)
}

/** Remembers that a delegation's subordinate turn read external web or email content. */
export function markDelegationReadExternalContent(delegationId: string): void {
  if (delegationId) {
    delegationExternalReads.set(delegationId, true)
  }
}

/** True when `delegationId` was recorded as having read external web or email content. */
export function didDelegationReadExternalContent(delegationId: string): boolean {
  return Boolean(delegationId && delegationExternalReads.get(delegationId) === true)
}

/** Marks the current turn of `sessionId` (and its main agent's current turn, if it is a sub-agent)
 *  as having read external web or email content. */
export function markTurnReadExternalContent(
  sessionId: string,
  explicitTurnId?: string | null
): void {
  if (!sessionId) {
    return
  }
  const turn = turnKeyOf(sessionId, explicitTurnId)
  if (explicitTurnId?.trim()) {
    activeTurnBySession.set(sessionId, turn)
  }
  taintedTurnBySession.set(sessionId, turn)
  const main = mainSessionOf(sessionId)
  if (main !== sessionId) {
    taintedTurnBySession.set(main, activeTurnBySession.get(main) ?? UNBOUND_TAINT)
  }
}

/** True when `sessionId` (or a sub-agent / its main session) read external web or email content in this turn. */
export function hasTurnReadExternalContent(
  sessionId: string,
  explicitTurnId?: string | null
): boolean {
  if (!sessionId) {
    return false
  }
  if (pendingNextTurnTaintBySession.get(sessionId) === true) {
    return true
  }
  const turn = turnKeyOf(sessionId, explicitTurnId)
  const own = taintedTurnBySession.get(sessionId)
  if (own === turn || own === UNBOUND_TAINT) {
    return true
  }
  const main = mainSessionOf(sessionId)
  if (main !== sessionId) {
    if (pendingNextTurnTaintBySession.get(main) === true) {
      return true
    }
    const mainTurn = turnKeyOf(main)
    const mainTaint = taintedTurnBySession.get(main)
    if (mainTaint === mainTurn || mainTaint === UNBOUND_TAINT) {
      return true
    }
  }
  return false
}

/** True when a shell command reads external web pages via Pelago's web CLI or a recognized page-read command. */
export function isExternalWebReadCommand(command: string): boolean {
  const trimmed = command.trim()
  if (!trimmed) {
    return false
  }
  if (isWebPageRead(trimmed) || commandInvokesGh(trimmed) || commandInvokesPublicWebClient(trimmed)) {
    return true
  }
  const tokens = parseGovernedTokens(trimmed)
  if (!tokens || tokens.length < 4) {
    return false
  }
  const [cli, group, sub, action] = tokens
  return (
    Boolean(cli && !cli.wasQuoted && /^(?:pelago|orca|orca-dev)$/.test(cli.text)) &&
    group?.text === 'bot' &&
    !group.wasQuoted &&
    sub?.text === 'web' &&
    !sub.wasQuoted &&
    (action?.text === 'read' || action?.text === 'search') &&
    !action.wasQuoted
  )
}

/** Marks the turn tainted when a Pelago Direct sandboxed tool reads external web or browser content. */
export function noteSandboxedExternalRead(
  toolName: string,
  parsedArgs: Record<string, unknown>,
  ctx: { sessionId: string; turnId?: string }
): void {
  const readsExternalWeb =
    toolName === 'web_fetch' ||
    toolName === 'web_search' ||
    isPelagoControlledBrowserToolName(toolName) ||
    (toolName === 'run_shell' &&
      typeof parsedArgs.command === 'string' &&
      isExternalWebReadCommand(parsedArgs.command))
  if (readsExternalWeb) {
    markTurnReadExternalContent(ctx.sessionId, ctx.turnId)
  }
}

/** Marks the turn tainted after a non-failed MCP tool call that reads external web/email/open-world content. */
export function noteMcpExternalRead(
  mcpMeta: Pick<PelagoDirectMcpToolMeta, 'rawToolName' | 'openWorldHint'>,
  ctx: { sessionId: string; turnId?: string },
  outcome: { isError: boolean; interrupted?: boolean }
): void {
  if (!outcome.isError && !outcome.interrupted && mcpToolReadsExternalContent(mcpMeta)) {
    markTurnReadExternalContent(ctx.sessionId, ctx.turnId)
  }
}

/** Test-only cleanup helper. */
export function clearTurnExternalReadsForTests(): void {
  activeTurnBySession.clear()
  taintedTurnBySession.clear()
  pendingNextTurnTaintBySession.clear()
  delegationExternalReads.clear()
}
