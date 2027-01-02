// What the chat record says about a turn the owner wrote in: the words, what was answered, and whether anything went out
// to the colleagues after them.
import { actsForOwner } from '../../../shared/bots/bot-acts-for'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { isRootTurnRecord, turnMessages } from '../bot-turn-messages'
import { stampedPerson } from '../bot-stamped-askers'
import { bare, commandOf, ONLY_LOOKS } from '../pelago-claims/claims-record'
import { saidByPerson } from './pelago-owner-words-of-turn'

export type OwnerTurn = {
  /** Of the last message of the owner in this turn. */
  messageId: string
  words: string
  /** Something was passed on, handed out, taken back or asked after it. */
  isPassedOn: boolean
  /** Anything else was done that is more than looking. */
  hasWorked: boolean
}

const REACHES_COLLEAGUES = /^(?:delegation_(?:progress|dispatch|ask|answer)|teammate_(?:send|reply))$/
const TAKES_BACK = /"(?:reject|cancel)"/
/** Engines that call every tool of Pelago through one say in the input which. */
const ONE_FOR_ALL = /^(?:use_tool|call_mcp_tool)$/
const COMMAND_REACHES =
  /\bbot\s+(?:dispatch|delegation\s+(?:progress|ask|answer|reject|cancel))\b|\borchestration\s+(?:send|reply)\b/i
/** Looks for tools, tasks or time, and tells nobody anything. */
const ONLY_KNOWS = /^(?:enable_tools|find_tools|delegation_(?:list|action|report)|run_history|company_overview|update_(?:steps|plan)|todo_?write)$/

function namedIn(input: unknown): string {
  if (typeof input !== 'object' || input === null) {
    return ''
  }
  for (const key of ['ToolName', 'tool_name', 'tool', 'name']) {
    const value: unknown = Reflect.get(input, key)
    if (typeof value === 'string') {
      return bare(value)
    }
  }
  return ''
}

type Call = { name?: string; input?: unknown; state?: string }

export function callReaches({ name = '', input, state }: Call): boolean {
  const own = bare(name)
  const called = ONE_FOR_ALL.test(own) ? namedIn(input) : own
  return (
    state !== 'failed' &&
    (REACHES_COLLEAGUES.test(called) ||
      (called === 'delegation_action' && TAKES_BACK.test(JSON.stringify(input) ?? '')) ||
      COMMAND_REACHES.test(commandOf(input)))
  )
}

const callsOf = ({ body }: AgentJournalRenderItem): Call[] =>
  body.kind === 'tool-call' ? [body] : body.kind === 'message' ? body.blocks.flatMap((block) => (block.type === 'tool-call' ? [block] : [])) : []

/** Null when the chat cannot be read, or the turn holds no words of the owner. */
export async function readOwnerTurn(sessionId: string, turnId?: string): Promise<OwnerTurn | null> {
  const host = getStructuredAgentSessionHost()
  if (!host?.hasSession(sessionId)) {
    return null
  }
  const { journal } = await host.conversation(sessionId)
  const { snapshot } = await journal.reads.operationWindow({
    ...(turnId ? { turnIds: [turnId] } : { latestTurns: 1 }),
    withoutToolOutput: true
  })
  const turn = snapshot.items.findLast(
    (item) => isRootTurnRecord(item) && (!turnId || readAgentJournalTurn(item.body)?.turnId === turnId)
  )
  const messages = turn ? (turnMessages(snapshot.items, snapshot.submissions, [turn])[0] ?? []) : []
  const owners = messages.filter(
    ({ body }) =>
      body.kind === 'message' &&
      saidByPerson(body) &&
      (!body.asker || actsForOwner([stampedPerson(body.asker, null)]))
  )
  const last = owners.at(-1)
  if (!last) {
    return null
  }
  const after = snapshot.items.slice(snapshot.items.indexOf(last) + 1).flatMap(callsOf)
  return {
    messageId: last.itemId,
    words: owners
      .flatMap(({ body }) => (body.kind === 'message' ? body.blocks.flatMap((block) => (block.type === 'text' ? [block.text.trim()] : [])) : []))
      .filter(Boolean)
      .join('\n\n'),
    isPassedOn: after.some(callReaches),
    hasWorked: after.some(({ name = '', state }) => state !== 'failed' && !ONLY_LOOKS.test(bare(name)) && !ONLY_KNOWS.test(bare(name)))
  }
}
