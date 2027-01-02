// The one entrance for Pelago's own tools on this host: who asks (the relay's token names the employee, the address the
// chat), which tools they have, and their calls, which run through the very function behind `pelago bot ...`.
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  coreEntranceTools,
  FIND_TOOLS,
  isToolEntranceTool,
  TOOL_ENTRANCE_ENGINES,
  unwrapToolUse,
  USE_TOOL,
  type ToolEntranceTool
} from '../../../shared/ztc-bots/pelago-tool-entrance'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import type { PelagoEmployeeToolRunResult } from '../../../shared/ztc-bots/pelago-employee-tool-contract'
import type { EmployeeSession } from '../../employee-actions/employee-tool-context'
import {
  FIND_TOOLS_DEFINITION,
  shortInList,
  findToolsText,
  missingArguments,
  USE_TOOL_DEFINITION
} from './tool-entrance-find'
import { ToolEntranceKeys, type ToolEntranceKeyStore } from './tool-entrance-keys'
import { answerEntranceRequest, type EntranceMcpTool, type EntranceToolAnswer } from './tool-entrance-mcp'
import { ENTRANCE_OFF_WORDS, NO_SUCH_TOOL_WORDS, waitingWords } from './tool-entrance-words'
import { requestLabel } from './tool-entrance-tools'
import { ToolTickets, type ToolTicketRow, type ToolTicketStore } from './tool-tickets'

/** Antigravity gives a call up after 180 s; the answer has to be back before. */
export const ANSWER_WITHIN_MS = 150_000

export type ToolEntrancePorts = {
  version: string
  isOn: () => Promise<boolean>
  /** The employee whose chat it is; null when it is none, or only reads. */
  employeeOf: (sessionId: string) => EmployeeSession | null
  /** All the employee may use in this chat, in the list or not. */
  toolsOf: (employee: EmployeeSession, sessionId: string) => Promise<readonly EntranceMcpTool[]>
  run: (input: {
    employee: EmployeeSession
    sessionId: string
    tool: ToolEntranceTool
    args: Record<string, unknown>
    signal: AbortSignal
  }) => Promise<PelagoEmployeeToolRunResult>
  keys: ToolEntranceKeyStore
  tickets: ToolTicketStore
  hasOpenSheet: (sessionId: string) => boolean
  onSheetsChanged: (sessionId: string, listener: (hasOpen: boolean) => void) => () => void
  onDeferredSettled: (row: ToolTicketRow) => void
  onClosed?: () => void
  answerWithinMs?: number
}

const refused = (text: string): EntranceToolAnswer => ({ text, isError: true })

export class ToolEntrance {
  readonly tickets: ToolTickets
  private readonly keys: ToolEntranceKeys
  /** What each chat's engine read at its start and keeps: a scheduled run in an old chat ends with a tool it lacks. */
  private readonly listed = new BoundedMap<string, ReadonlySet<string>>({ maxEntries: 2_000 })

  constructor(private readonly ports: ToolEntrancePorts) {
    this.keys = new ToolEntranceKeys(ports.keys)
    this.tickets = new ToolTickets({
      store: ports.tickets,
      hasOpenSheet: ports.hasOpenSheet,
      onDeferredSettled: ports.onDeferredSettled,
      ...(ports.onClosed ? { onClosed: ports.onClosed } : {}),
      answerWithinMs: ports.answerWithinMs ?? ANSWER_WITHIN_MS
    })
  }

  /** The entrance's address for a chat that starts; null where the employee keeps to the commands. */
  async pathFor(chat: { sessionId: string; botId: string; engine: string }): Promise<string | null> {
    if (!TOOL_ENTRANCE_ENGINES.has(chat.engine) || !(await this.ports.isOn())) {
      return null
    }
    return this.keys.pathFor({ sessionId: chat.sessionId, botId: chat.botId })
  }

  /** False: nobody has this address, or not with this token. */
  async handle(request: {
    key: string
    /** The employee the relay's token names. */
    botId: string
    req: IncomingMessage
    res: ServerResponse
    body: Buffer | undefined
    signal: AbortSignal
  }): Promise<boolean> {
    const chat = await this.keys.chatOf(request.key, request.botId)
    if (!chat) {
      return false
    }
    await answerEntranceRequest(request.req, request.res, request.body, {
      version: this.ports.version,
      tools: async () => {
        const employee = this.employee(chat)
        if (!employee || !(await this.ports.isOn())) {
          return []
        }
        const core = coreEntranceTools(await this.ports.toolsOf(employee, chat.sessionId))
        this.listed.set(chat.sessionId, new Set(core.map(({ name }) => name)))
        return [...core.map(shortInList), FIND_TOOLS_DEFINITION, USE_TOOL_DEFINITION]
      },
      call: (name, args) => this.call(chat, name, args, request.signal)
    })
    return true
  }

  /** The tools of the chat that are not in its list; null where the chat is no active employee's. */
  async toolsBesideList(sessionId: string): Promise<ReadonlySet<string> | null> {
    const employee = this.ports.employeeOf(sessionId)
    if (!employee) {
      return null
    }
    const mine = await this.ports.toolsOf(employee, sessionId)
    const listed =
      this.listed.peek(sessionId) ?? new Set(coreEntranceTools(mine).map(({ name }) => name))
    return new Set(mine.map(({ name }) => name).filter((name) => !listed.has(name)))
  }

  /** The same request came as a typed command while it is open here: it joins, and nobody is asked or served twice. */
  async joinOpen(request: {
    botId: string
    sessionId: string
    tool: ToolEntranceTool
    args: Record<string, unknown>
    signal: AbortSignal
  }): Promise<EntranceToolAnswer | null> {
    const { signal, ...call } = request
    return this.tickets.isOpen(call)
      ? this.request(call, signal, () => Promise.reject(new Error('This request is no longer open.')))
      : null
  }

  private employee(chat: { sessionId: string; botId: string }): EmployeeSession | null {
    const employee = this.ports.employeeOf(chat.sessionId)
    return employee?.bot.id === chat.botId ? employee : null
  }

  private async call(
    chat: { sessionId: string; botId: string },
    called: string,
    given: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<EntranceToolAnswer | null> {
    const use = unwrapToolUse(called, given)
    if (!use) {
      return refused(`Nothing was done: ${USE_TOOL} needs \`name\` and \`arguments\` (one object).`)
    }
    const { name, args } = use
    if (name !== FIND_TOOLS && !isToolEntranceTool(name)) {
      return called === USE_TOOL ? refused(NO_SUCH_TOOL_WORDS) : null
    }
    const employee = this.employee(chat)
    if (!employee || employee.bot.paused) {
      return refused('This tool works only in a chat of an active employee.')
    }
    const isOn = await this.ports.isOn()
    if (name === FIND_TOOLS) {
      return isOn
        ? {
            text: findToolsText(
              typeof args.query === 'string' ? args.query : '',
              await this.ports.toolsOf(employee, chat.sessionId)
            ),
            isError: false
          }
        : refused(ENTRANCE_OFF_WORDS)
    }
    const request = { ...chat, tool: name, args }
    // A request that is open goes on when the tools are switched off: as a command it would be done a second time.
    if (!isOn && !this.tickets.isOpen(request)) {
      return refused(ENTRANCE_OFF_WORDS)
    }
    if (called === USE_TOOL && isOn) {
      const tool = (await this.ports.toolsOf(employee, chat.sessionId)).find((one) => one.name === name)
      if (!tool) {
        return refused(NO_SUCH_TOOL_WORDS)
      }
      const missing = missingArguments(tool, args)
      if (missing) {
        return refused(missing)
      }
    }
    return this.request(request, signal, (own) =>
      this.ports.run({ employee, sessionId: chat.sessionId, tool: name, args, signal: own })
    )
  }

  private async request(
    request: { sessionId: string; botId: string; tool: ToolEntranceTool; args: Record<string, unknown> },
    callerGone: AbortSignal,
    run: (signal: AbortSignal) => Promise<PelagoEmployeeToolRunResult>
  ): Promise<EntranceToolAnswer> {
    const answer = await this.tickets.call({
      ...request,
      label: requestLabel(request.tool, request.args),
      callerGone,
      run
    })
    if (answer.kind === 'done') {
      return answer.result
    }
    if (answer.phase === 'sheet') {
      this.watchSheet(request.sessionId)
    }
    return { text: waitingWords(answer), isError: false }
  }

  /** Once the sheet is answered the work may have begun: after a restart nobody may then say "nothing was done". */
  private watchSheet(sessionId: string): void {
    const stop = this.ports.onSheetsChanged(sessionId, (hasOpen) => {
      if (!hasOpen) {
        stop()
        void this.tickets.sheetClosed(sessionId)
      }
    })
    if (!this.ports.hasOpenSheet(sessionId)) {
      stop()
      void this.tickets.sheetClosed(sessionId)
    }
  }
}
