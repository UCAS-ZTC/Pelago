// What a turn had already done when its account ran out of quota, read from the chat's own record: the model that
// takes over is told, so that nothing is sent, paid, changed or written twice.
import { CARRY_ON_NOTE_HEAD } from '../../../shared/ztc-bots/pelago-host-notes'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { isSubagentProducerLinkage } from '../../native-chat/agent-session-wire/journal-ingress/pelago-assistant-message-attribution'
import { sanitizeHandoffText } from '../../native-chat/agent-session-wire/operations/pelago-provider-handoff-enrichment'
import { isStrictReadOnlyShellCommand } from '../../pelago-direct/pelago-direct-readonly-shell'
import { isServerLook } from '../../pelago-direct/pelago-direct-server-looks'
import { bare, COMMAND, commandOf, ONLY_LOOKS, REFUSED } from '../pelago-claims/claims-record'

export type DoneBefore = {
  /** One line for each thing done, the oldest first. */
  done: string[]
  /** Begun, and no end is on record. */
  unclear: string[]
}

/** The employee's own notes, and looks at a page or at Pelago's lists: doing them again changes nothing. */
const HARMLESS =
  /^(?:enable_tools|find_tools|toolsearch|tool_search|update_steps|todo_?write|update_plan|exit_?plan_?mode|wait_agent|browser_(?:open|snapshot|screenshot|scroll)|(?:delegation|pipeline)_list|pipeline_run_status|run_history)$/
const MAX_LINE = 240
const MAX_LINES = 40

type Call = { name?: string; input?: unknown; state?: string; output?: unknown }

function answerOf(output: unknown): string {
  return typeof output === 'object' && output !== null && 'head' in output ? String(output.head) : ''
}

function onlyLooks(name: string, command: string): boolean {
  if (ONLY_LOOKS.test(name) || HARMLESS.test(name)) {
    return true
  }
  if (name === 'server_run') {
    return isServerLook(command)
  }
  return (
    COMMAND.test(name) &&
    command !== '' &&
    (isStrictReadOnlyShellCommand(command) || isServerLook(command))
  )
}

function briefOf(input: unknown, command: string): string {
  if (typeof input !== 'object' || input === null) {
    return typeof input === 'string' ? input : ''
  }
  const server: unknown = Reflect.get(input, 'server')
  if (command) {
    return typeof server === 'string' ? `${server}: ${command}` : command
  }
  return Object.entries(input)
    .map(([key, value]) => `${key}=${typeof value === 'string' ? value : JSON.stringify(value)}`)
    .map((part) => (part.length > 120 ? `${part.slice(0, 117)}...` : part))
    .join(', ')
}

const line = (text: string): string => {
  const plain = sanitizeHandoffText(text).replace(/\s+/g, ' ').trim()
  return plain.length > MAX_LINE ? `${plain.slice(0, MAX_LINE - 3)}...` : plain
}

export function readDoneBefore(items: readonly AgentJournalRenderItem[]): DoneBefore {
  const done: string[] = []
  const unclear: string[] = []
  const addCall = (call: Call): void => {
    const name = bare(call.name ?? '')
    const command = commandOf(call.input)
    const answer = answerOf(call.output)
    if (onlyLooks(name, command) || (call.state === 'failed' && REFUSED.test(answer))) {
      return
    }
    const said = `${name}: ${briefOf(call.input, command)}`
    if (call.state === 'completed') {
      done.push(line(said))
    } else if (call.state === 'failed' && command) {
      done.push(`${line(said)} (ended with an error)`)
    } else {
      unclear.push(line(said))
    }
  }
  for (const item of items) {
    const { body } = item
    if (isSubagentProducerLinkage(item)) {
      continue
    }
    switch (body.kind) {
      case 'tool-call':
        addCall(body)
        break
      case 'diff':
        done.push(line(`changed file: ${[body.path, ...(body.paths ?? [])].filter(Boolean).join(', ')}`))
        break
      case 'agent-start':
        unclear.push('a sub-agent was started')
        break
      case 'question':
        done.push(line(`asked the owner: ${body.question}`))
        break
      case 'message':
        for (const block of body.blocks) {
          if (block.type === 'tool-call') {
            addCall(block)
          } else if (block.type === 'background-task' || block.type === 'subagent') {
            unclear.push('background work was started')
          }
        }
        break
      default:
    }
  }
  return { done: [...new Set(done)], unclear: [...new Set(unclear)] }
}

const DONE_HEAD = 'Already done, never do it again:'
const UNCLEAR_HEAD = 'Begun with no known end, check before you repeat it:'

function linesUnder(note: readonly string[], head: string): string[] {
  const start = note.indexOf(head)
  const rest = start === -1 ? [] : note.slice(start + 1)
  const end = rest.findIndex((entry) => !entry.startsWith('- '))
  return (end === -1 ? rest : rest.slice(0, end)).map((entry) => entry.slice(2))
}

/** Takes the note of an earlier change off again: its lists go into the next one. */
export function splitCarryOnNote(text: string): { text: string; before: DoneBefore } {
  const at = text.lastIndexOf(`\n\n${CARRY_ON_NOTE_HEAD}\n`)
  if (at === -1) {
    return { text, before: { done: [], unclear: [] } }
  }
  const note = text.slice(at + 2).split('\n')
  return {
    text: text.slice(0, at),
    before: { done: linesUnder(note, DONE_HEAD), unclear: linesUnder(note, UNCLEAR_HEAD) }
  }
}

const listed = (head: string, lines: readonly string[]): string[] =>
  lines.length === 0
    ? []
    : [
        head,
        ...(lines.length > MAX_LINES ? [`- ${lines.length - MAX_LINES} earlier steps, see above`] : []),
        ...lines.slice(-MAX_LINES).map((entry) => `- ${entry}`)
      ]

/** The message once more, with what was done on it before; unchanged when nothing was. */
export function withCarryOnNote(text: string, from: string, before: DoneBefore): string {
  if (before.done.length === 0 && before.unclear.length === 0) {
    return text
  }
  return [
    `${text}\n`,
    CARRY_ON_NOTE_HEAD,
    `${from} ran out of quota in the middle of this. It is not new work: go on where it stopped.`,
    ...listed(DONE_HEAD, before.done),
    ...listed(UNCLEAR_HEAD, before.unclear)
  ].join('\n')
}
