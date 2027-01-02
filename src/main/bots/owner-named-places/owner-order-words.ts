// What the owner himself wrote about the work of a chat: his messages in it, and his task, his corrections and answers
// as the host delivered them. Followed from a task up to the chat or task it came from. What an employee wrote on the
// way, also in the task it handed on, is not among it: it may come from anywhere.
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { PELAGO_OWNER_ORIGIN_LABEL } from '../../../shared/orchestration/workers/dispatched-worker-attention'
import { nextFence } from '../../../shared/ztc-bots/pelago-notice-text'
import { DELEGATION_DISPATCH_SOURCE, DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { isRootUserMessage } from '../bot-turn-messages'
import { personSendsOf } from '../bot-typed-in-orca'
import { ownerNamedPlacesDeps } from './approved-external-read-places'
import {
  isVerifiedOwnerTypedMessage,
  MAX_OWNER_NAMED_TURNS,
  messageTextOf,
  type OwnerNamedPlacesCollectorDeps
} from './owner-named-places-collector'
import { MAX_DELEGATION_INHERITANCE_DEPTH, resolveDelegationParentSessionId } from './owner-named-places-delegation'

/** Only the host writes these sources, and the name of an employee in this line always ends in its role. */
const OWNER_HEADER = new RegExp(
  `^\\[Pelago (?:Directive|Rework Request|Delegation Answer)\\b[^\\]\\n]* From: ${PELAGO_OWNER_ORIGIN_LABEL}\\]$`
)

function deliveredOwnerWords(item: AgentJournalRenderItem): string[] {
  const { body } = item
  if (
    body.kind !== 'message' ||
    body.from ||
    (body.memorySource !== DELEGATION_DISPATCH_SOURCE && body.memorySource !== DELEGATION_UPDATE_SOURCE)
  ) {
    return []
  }
  const lines = messageTextOf(item).split('\n')
  // An answer given after the employee read foreign content is marked with such a line of its own.
  if (!OWNER_HEADER.test(lines[0] ?? '') || lines.some((line) => line.startsWith('[Pelago: '))) {
    return []
  }
  const title = /^Title: (.+)$/.exec(lines[1] ?? '')?.[1]
  const quoted = nextFence(lines, 1)
  return [...(title ? [title] : []), ...(quoted ? [quoted.text] : [])]
}

async function ownerWordsIn(sessionId: string, deps: OwnerNamedPlacesCollectorDeps): Promise<string[]> {
  const reads = await deps.readJournal(sessionId)
  if (!reads) {
    return []
  }
  const { snapshot } = await reads.operationWindow({ latestTurns: MAX_OWNER_NAMED_TURNS, turnShape: true })
  const sends = personSendsOf(snapshot.submissions)
  const words: string[] = []
  for (const item of snapshot.items) {
    if (!isRootUserMessage(item)) {
      continue
    }
    words.push(
      ...((await isVerifiedOwnerTypedMessage(item, snapshot.submissions, sends, reads))
        ? [messageTextOf(item)]
        : deliveredOwnerWords(item))
    )
  }
  return words
}

export async function readOwnerOrderWords(sessionId: string, deps: OwnerNamedPlacesCollectorDeps): Promise<string[]> {
  const words: string[] = []
  const seen = new Set<string>()
  let chat: string | null = sessionId
  while (chat && !seen.has(chat) && seen.size <= MAX_DELEGATION_INHERITANCE_DEPTH) {
    seen.add(chat)
    words.push(...(await ownerWordsIn(chat, deps).catch(() => [])))
    const task = (await deps.findDelegationForSession?.(chat).catch(() => null)) ?? null
    chat = task && (await resolveDelegationParentSessionId(task, deps.getDelegation))
  }
  return words
}

export const readRuntimeOwnerOrderWords = (runtime: OrcaRuntimeService, sessionId: string): Promise<string[]> =>
  readOwnerOrderWords(sessionId, ownerNamedPlacesDeps(runtime))
