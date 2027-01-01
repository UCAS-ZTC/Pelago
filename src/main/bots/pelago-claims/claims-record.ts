// What the chat record of a task shows of the work done in it. The rows of all engines look alike here: a call has a
// name, an input, an end and an answer; Codex's own patches and every other changed file leave a row of their own.
import { posix } from 'node:path'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'

/** yes: something ran that could have done it; failed: all that could have were refused or failed; no: nothing did. */
export type CouldHave = 'yes' | 'failed' | 'no'

export type WorkRecord = {
  /** Whether nothing was done, as far as changing or sending something goes. */
  change: CouldHave
  /** The same for looking something up. */
  look: CouldHave
  /** What calls that were not refused said and got back, for finding a file's name in it. */
  said: string[]
  /** What such calls were given, without what they got back. */
  given: string[]
  /** What calls that only looked got back: names that stand in it were read, not made. */
  read: string[]
  /** Some of what was read is not kept in full: a name may stand in the rest. */
  readMore: boolean
  /** Folders such calls worked in. */
  folders: string[]
  /** Some work was done on another machine, whose files cannot be seen from here. */
  elsewhere: boolean
  /** Connected tools that answered. */
  servers: string[]
}

/** About the work, not the work: these calls change and find nothing outside Pelago. */
const TALK =
  /^(?:delegation_(?:report|progress|ask|escalate)|run_result|enable_tools|find_tools|use_tool|update_steps|ask_user_question|ask_question|request_user_input(?:_async)?|todo_?write|update_plan|exit_?plan_?mode|wait_agent|approval_request)$/
const HAND_IN = /^(?:delegation_report|run_result)$/
/** Calls that can find something and change nothing. */
export const ONLY_LOOKS =
  /^(?:read|read_file|view_file|list_files|list_dir|ls|glob|grep|grep_search|find_by_name|web_search|search_web|websearch|web_fetch|webfetch|read_url_content|shared_memory_read|vault_list_credentials|list_resources|read_mcp_resource|governance_matrix|resolve_reference|toolsearch|tool_search)$/
export const COMMAND = /^(?:run_shell|execute|shell|bash|powershell|command_execution|commandexecution|run_command|local_shell)$/
const OTHER_MACHINE = /^(?:server_run|server_copy|code_task_start)$/
const OTHER_MACHINE_COMMAND = /(?:^|[\s"'&|;(])(?:ssh|scp|sftp|rsync|docker|podman|kubectl|wsl|adb)(?:\.exe)?\s/i
/** What a refused call answers; a command that ran and ended with an error may still have done its work. */
export const REFUSED =
  /^\s*(?:Nothing (?:of this )?was run|The owner rejected|Session closed before approval|declaring permissions|permission check failed|Error \(|\[?Pelago: (?:refused|blocked)|(?:The )?user (?:rejected|denied|declined)|.{0,40}approval (?:was )?(?:denied|rejected))/i
const HAND_IN_COMMAND = /(?:^|[\s"'])(?:pelago|orca)(?:\.cmd|\.exe)?\s+bot\s+(report|run-result|progress|ask|escalate)\b/i
const MAX_SAID = 2_000
const MAX_LENGTH = 8_000

const isCut = (output: unknown): boolean =>
  typeof output === 'object' && output !== null && 'truncated' in output && output.truncated === true

export const bare = (name: string): string => (name.trim().toLowerCase().split('__').at(-1) ?? '').split('/').at(-1) ?? ''

/** Antigravity calls every connected tool by one name; the input says which. */
const serverInInput = (input: unknown): string | null =>
  typeof input === 'object' && input !== null && 'ServerName' in input && typeof input.ServerName === 'string'
    ? input.ServerName
    : null

const serverOf = (name: string, input: unknown, identity?: { server: string }): string | null =>
  identity?.server ??
  serverInInput(input) ?? /^mcp__(.+?)__/.exec(name)?.[1] ?? /^([^/\s]+)\/[^/\s]+$/.exec(name)?.[1] ?? null

/** Each part cut for itself: a path may stand behind a long content. */
function textOf(input: unknown): string {
  const parts = typeof input === 'object' && input !== null ? Object.values(input) : [input]
  return parts
    .map((part) => (typeof part === 'string' ? part : (JSON.stringify(part) ?? '')).slice(0, MAX_LENGTH))
    .join('\n')
}

export function commandOf(input: unknown): string {
  if (typeof input !== 'object' || input === null) {
    return ''
  }
  for (const key of ['command', 'CommandLine', 'command_line', 'commandLine', 'cmd']) {
    const value: unknown = Reflect.get(input, key)
    if (typeof value === 'string') {
      return value
    }
    if (Array.isArray(value)) {
      return value.filter((part) => typeof part === 'string').join(' ')
    }
  }
  return ''
}

/** Absolute folders of this computer that a call names; `/d/x` is how Git Bash writes `D:/x`. */
export function foldersIn(text: string): string[] {
  const plain = text.replace(/\\\\/g, '\\').replace(/\\/g, '/')
  const found = new Set<string>()
  for (const [whole] of plain.matchAll(/(?<![A-Za-z])[A-Za-z]:\/[^\s"'<>|*?`,;\uff0c\u3002\uff1b\uff08\uff09()]+/g)) {
    found.add(whole.replace(/\/+$/, ''))
  }
  for (const [, drive, rest] of plain.matchAll(/(?<=^|[\s"'=])\/([a-z])(\/[^\s"'<>|*?`,;]+)/g)) {
    found.add(`${drive!.toUpperCase()}:${rest!}`)
  }
  return [...found].map((path) => (/\.\w{1,6}$/.test(path) ? posix.dirname(path) : path))
}

/** True when the command does nothing but hand in, ask or tell how far it is. */
function onlyTalks(command: string): string | null {
  const verb = HAND_IN_COMMAND.exec(command)
  if (!verb) {
    return null
  }
  const first = command.replace(/^.*?-(?:Command|c|lc)\s+/i, '').replace(/^["'\s&]+/, '')
  return /^(?:pelago|orca)/i.test(first) && !/&&|\|\||;\s*\S|\n\s*\S/.test(first) ? verb[1]!.toLowerCase() : null
}

/** Reads the rows of a task, one after the other. */
export class WorkRecordReader {
  private readonly calls = { change: { yes: 0, failed: 0 }, look: { yes: 0, failed: 0 } }
  private readonly record: Omit<WorkRecord, 'change' | 'look'> = {
    said: [],
    given: [],
    read: [],
    readMore: false,
    folders: [],
    elsewhere: false,
    servers: []
  }
  /** A call that hands the result in has begun and not ended: the record is up to date. */
  isHandingIn = false

  add(body: AgentJournalRenderItem['body']): void {
    switch (body.kind) {
      case 'diff':
        this.did('change')
        this.keep([body.path, ...(body.paths ?? [])].join('\n'))
        return
      case 'tool-call':
        this.addCall(body)
        return
      case 'agent-start':
        this.did('change')
        return
      case 'message':
        for (const block of body.blocks) {
          if (block.type === 'tool-call') {
            this.addCall(block)
          } else if (block.type === 'background-task' || block.type === 'subagent' || (block.type === 'image-ref' && body.role === 'assistant')) {
            this.did('change')
          }
        }
        break
      default:
    }
  }

  read(): WorkRecord {
    const ended = ({ yes, failed }: { yes: number; failed: number }): CouldHave =>
      yes > 0 ? 'yes' : failed > 0 ? 'failed' : 'no'
    return { ...this.record, change: ended(this.calls.change), look: ended(this.calls.look) }
  }

  private did(what: 'change' | 'look', failed = false): void {
    // What can change something can also find something.
    for (const side of what === 'change' ? (['change', 'look'] as const) : (['look'] as const)) {
      this.calls[side][failed ? 'failed' : 'yes'] += 1
    }
  }

  private keep(text: string): void {
    if (this.record.said.length >= MAX_SAID) {
      // Too much to keep: what is not found in it may have been said all the same.
      this.record.elsewhere = true
      return
    }
    this.record.said.push(text.toLowerCase())
    this.record.folders.push(...foldersIn(text).filter((folder) => !this.record.folders.includes(folder)))
  }

  private addCall(call: {
    name?: string
    input?: unknown
    state?: string
    output?: unknown
    mcpIdentity?: { server: string }
  }): void {
    const name = bare(call.name ?? '')
    const command = commandOf(call.input)
    const talk = TALK.test(name) ? name : COMMAND.test(name) ? onlyTalks(command) : null
    if (talk) {
      this.isHandingIn ||= call.state === 'running' && (HAND_IN.test(name) || talk === 'report' || talk === 'run-result')
      return
    }
    const answer =
      typeof call.output === 'object' && call.output !== null && 'head' in call.output ? String(call.output.head) : ''
    const isCommand = COMMAND.test(name)
    const failed = call.state === 'failed' && (!isCommand || REFUSED.test(answer))
    this.did(ONLY_LOOKS.test(name) ? 'look' : 'change', failed)
    if (failed) {
      return
    }
    const server = serverOf(call.name ?? '', call.input, call.mcpIdentity)
    if (server && !this.record.servers.includes(server)) {
      this.record.servers.push(server)
    }
    this.record.elsewhere ||= OTHER_MACHINE.test(name) || (isCommand && (OTHER_MACHINE_COMMAND.test(command) || command.length > MAX_LENGTH))
    if (ONLY_LOOKS.test(name)) {
      this.record.read.push(answer.toLowerCase())
      this.record.readMore ||= answer === '' || isCut(call.output)
    } else {
      const given = textOf(call.input)
      this.keep(`${given}\n${answer.slice(0, MAX_LENGTH)}`)
      if (this.record.given.length < MAX_SAID) {
        this.record.given.push(given.toLowerCase())
      }
    }
  }
}
