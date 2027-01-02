// What a chat's record says about work handed out, questions and approvals: what each became, and what still waits.
// Only what a turn did counts, never the numbers in a list it merely looked at.
import { nextFence } from '../../../shared/ztc-bots/pelago-notice-text'
import type { ChatCall, ChatTurn } from './chat-turns'

export type HandedOutTask = { id: string; title: string; to: string; state: string }

export type ChatLedger = {
  tasks: Map<string, HandedOutTask>
  /** Questions and approval requests without an answer so far, by their number. */
  waiting: Map<string, string>
  /** Orders this employee has handed in. Its own questions about them no longer hold anything up. */
  handedIn: Set<string>
}

const ID_RE = /\b[DQP]-[0-9a-f]{6,32}\b/g
const TASK_ID_RE = /\bD-[0-9a-f]{6,32}\b/g
const BATCH_LINE_RE = /^- \*\*(D-[0-9a-f]+)\*\* \((.*?) \u00b7 ([A-Za-z_-]+)\)(?:: (.*))?$/gm
const REPORT_HEADER_RE =
  /^Pelago (?:Auto-Captured Report|Corrected Report|Late Batch Recovery|Review Reminder|Review Escalation)/
const ANSWER_HEADER_RE = /^Pelago (?:Delegation Answer|Assignee Reply)/
const ASKED_HEADER_RE = /^Pelago (?:Delegation Question|Issuer Question|Approval Request)/
const ACTION_STATES: Readonly<Record<string, string>> = {
  accept: 'accepted',
  reject: 'sent back for rework',
  cancel: 'canceled'
}
const OPEN_STATES: ReadonlySet<string> = new Set(['out', 'sent back for rework'])

export const textAt = (fields: Record<string, unknown>, key: string): string => {
  const value = fields[key]
  return typeof value === 'string' ? value.trim() : ''
}

export const idsIn = (text: string): string[] => [...new Set(text.match(ID_RE) ?? [])]

/** The tool a call names, without the name of the server that other engines put before it. */
export const toolNameOf = (call: ChatCall): string => call.name.replace(/^(?:mcp__)?pelago(?:__|[/.])/, '')

/** The number a handed-out task got, as the tool or as the command answers it. */
export const dispatchedId = (output: string): string | undefined =>
  (/"delegationId":\s*"(D-[0-9a-f]+)"/.exec(output) ?? /^Dispatched (D-[0-9a-f]+)/m.exec(output))?.[1]

export const isOpenTask = (task: HandedOutTask): boolean => OPEN_STATES.has(task.state)

function settle(ledger: ChatLedger, id: string, state: string, more?: { title?: string; to?: string }): void {
  const known = ledger.tasks.get(id)
  if (known) {
    known.state = state
  } else if (more) {
    ledger.tasks.set(id, { id, title: more.title ?? '', to: more.to ?? '', state })
  }
}

function readOpener(ledger: ChatLedger, { opener }: ChatTurn): void {
  const { header, text } = opener
  if (!header) {
    return
  }
  const ids = idsIn(header)
  const task = ids.find((id) => id.startsWith('D-'))
  const asked = ids.find((id) => !id.startsWith('D-'))
  if (task && header.startsWith('Pelago Rework Request')) {
    ledger.handedIn.delete(task)
  }
  const outcome = /^Pelago Delegation ([A-Z_]+)(?: |$)/.exec(header)?.[1]
  if (header.startsWith('Pelago Batch ')) {
    for (const [, id, to, state, title] of text.matchAll(BATCH_LINE_RE)) {
      settle(ledger, id!, /submitted|captured/.test(state!) ? 'reported' : state!, { title, to })
    }
  } else if (task && (outcome || REPORT_HEADER_RE.test(header))) {
    settle(ledger, task, outcome?.toLowerCase() ?? 'reported')
  } else if (asked && ANSWER_HEADER_RE.test(header)) {
    ledger.waiting.delete(asked)
  } else if (asked && ASKED_HEADER_RE.test(header)) {
    const words = nextFence(text.split('\n'), 1)?.text ?? ''
    ledger.waiting.set(asked, `${header.replace(/^Pelago /, '')}: ${words}`)
  }
}

function readCall(ledger: ChatLedger, call: ChatCall): void {
  if (call.failed) {
    return
  }
  const { input, output } = call
  const at = (key: string): string => textAt(input, key)
  switch (toolNameOf(call)) {
    case 'delegation_dispatch': {
      const id = dispatchedId(output)
      if (id) {
        ledger.tasks.set(id, { id, title: at('title'), to: at('to_bot'), state: 'out' })
      }
      break
    }
    case 'delegation_action': {
      const state = ACTION_STATES[at('action')]
      const ids = at('delegation_id') ? [at('delegation_id')] : (output.match(TASK_ID_RE) ?? [])
      for (const id of state ? ids : []) {
        settle(ledger, id, state!)
      }
      break
    }
    case 'delegation_report':
      ledger.handedIn.add(at('delegation_id') || (/"delegationId":\s*"(D-[0-9a-f]+)"/.exec(output)?.[1] ?? ''))
      break
    case 'delegation_ask': {
      const id = /\bQ-[0-9a-f]{6,32}\b/.exec(output)?.[0]
      if (id && !/"status":\s*"answered"/.test(output)) {
        const who = /"waitingOn":\s*"([^"\n]+)"/.exec(output)?.[1]
        ledger.waiting.set(id, `question to ${who ?? 'whoever gave the task'}: ${at('question')}`)
      }
      break
    }
    case 'delegation_answer':
      ledger.waiting.delete(at('question_id'))
      break
    case 'approval_decide':
      ledger.waiting.delete(at('proposal_id'))
      break
    default:
  }
}

export function chatLedger(turns: readonly ChatTurn[]): ChatLedger {
  const ledger: ChatLedger = { tasks: new Map(), waiting: new Map(), handedIn: new Set() }
  for (const turn of turns) {
    readOpener(ledger, turn)
    turn.calls.forEach((call) => readCall(ledger, call))
  }
  return ledger
}
