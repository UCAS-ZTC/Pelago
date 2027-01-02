// Recipient reply-mode registry and formatting for `teammate_reply` vs CLI orchestration replies.
import { callsPelagoTools } from '../../../../bots/ztc-shared/pelago-calls-tools'

export type PelagoDirectRecipientPredicate = (lookup: {
  toHandle?: string
  botId?: string
}) => boolean

export type RecipientAgentResolver = (lookup: {
  toHandle?: string
  botId?: string
}) => string | null | undefined

export type RecipientTeammateReplyMode = 'direct' | 'tools' | 'cli'

const SESSION_HANDLE = 'orca_session_id:'

let pelagoDirectRecipientPredicate: PelagoDirectRecipientPredicate | null = null
let recipientAgentResolver: RecipientAgentResolver | null = null

/** Registers a live runtime lookup identifying whether a recipient mailbox/bot runs on `pelago-direct`. */
export function registerPelagoDirectRecipientPredicate(
  predicate: PelagoDirectRecipientPredicate | null
): void {
  pelagoDirectRecipientPredicate = predicate
}

/** Registers a live runtime lookup resolving the recipient mailbox/bot's agent id. */
export function registerRecipientAgentResolver(resolver: RecipientAgentResolver | null): void {
  recipientAgentResolver = resolver
}

/** Resolves whether a recipient replies via Pelago Direct, tool-entrance `teammate_reply`, or CLI. */
export function resolveRecipientReplyMode(lookup: {
  toHandle?: string
  botId?: string
  recipientAgent?: string
}): RecipientTeammateReplyMode {
  const sessionId = lookup.toHandle?.startsWith(SESSION_HANDLE)
    ? lookup.toHandle.slice(SESSION_HANDLE.length)
    : undefined
  if (lookup.recipientAgent !== undefined) {
    if (lookup.recipientAgent === 'pelago-direct') {
      return 'direct'
    }
    return callsPelagoTools(lookup.recipientAgent, sessionId) ? 'tools' : 'cli'
  }
  const resolvedAgent = recipientAgentResolver?.(lookup)
  if (resolvedAgent) {
    if (resolvedAgent === 'pelago-direct') {
      return 'direct'
    }
    return callsPelagoTools(resolvedAgent, sessionId) ? 'tools' : 'cli'
  }
  return pelagoDirectRecipientPredicate?.(lookup) === true ? 'direct' : 'cli'
}

/** Returns true when the recipient calls `teammate_reply` directly (Pelago Direct or enabled tool entrance). */
export function isPelagoDirectRecipient(lookup: {
  toHandle?: string
  botId?: string
  recipientAgent?: string
}): boolean {
  return resolveRecipientReplyMode(lookup) !== 'cli'
}

/** Formats the `teammate_reply` call hint without mentioning `run_shell` to tool-entrance engines. */
export function formatNativeTeammateReplyCall(
  mode: Exclude<RecipientTeammateReplyMode, 'cli'>,
  messageId: string,
  body: string
): string {
  if (mode === 'direct') {
    return `call native tool teammate_reply({ message_id: "${messageId}", body: "${body}" }) \u2014 NEVER invoke run_shell with orchestration reply`
  }
  return `call tool \`teammate_reply\` ({ message_id: "${messageId}", body: "${body}" })`
}

/** Returns native `teammate_reply` guidance for tool-calling recipients, or `cliFallback` otherwise. */
export function formatRecipientReplyGuidance(
  lookup: { toHandle?: string; botId?: string; recipientAgent?: string },
  messageId: string,
  body: string,
  cliFallback: string
): string {
  const mode = resolveRecipientReplyMode(lookup)
  return mode === 'cli' ? cliFallback : formatNativeTeammateReplyCall(mode, messageId, body)
}
