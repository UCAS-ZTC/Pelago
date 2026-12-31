// The one entrance for Pelago's own tools on this host: who asks (the relay's token names the employee, the address the
// chat), which tools they have, and their calls, which run through the very function behind `pelago bot ...`.
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  isToolEntranceTool,
  TOOL_ENTRANCE_ENGINES,
  type ToolEntranceTool
} from '../../../shared/ztc-bots/pelago-tool-entrance'
import type { PelagoEmployeeToolRunResult } from '../../../shared/ztc-bots/pelago-employee-tool-contract'
import type { EmployeeSession } from '../../employee-actions/employee-tool-context'
import { ToolEntranceKeys, type ToolEntranceKeyStore } from './tool-entrance-keys'
import { answerEntranceRequest, type EntranceMcpTool, type EntranceToolAnswer } from './tool-entrance-mcp'
import { ENTRANCE_OFF_WORDS, waitingWords } from './tool-entrance-words'
import { requestLabel } from './tool-entrance-tools'
import { ToolTickets, type ToolTicketRow, type ToolTicketStore } from './tool-tickets'

/** Antigravity gives a call up after 180 s; the answer has to be back before. */
export const ANSWER_WITHIN_MS = 150_000

export type ToolEntrancePorts = {
  version: string
  isOn: () => Promise<boolean>
  /** The employee whose chat it is; null when it is none, or only reads. */
  employeeOf: (sessionId: string) => EmployeeSession | null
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
        return employee && (await this.ports.isOn())
          ? this.ports.toolsOf(employee, chat.sessionId)
          : []
      },
      call: (name, args) => this.call(chat, name, args, request.signal)
    })
    return true
  }

  private employee(chat: { sessionId: string; botId: string }): EmployeeSession | null {
    const employee = this.ports.employeeOf(chat.sessionId)
    return employee?.bot.id === chat.botId ? employee : null
  }

  private async call(
    chat: { sessionId: string; botId: string },
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<EntranceToolAnswer | null> {
    if (!isToolEntranceTool(name)) {
      return null
    }
    const employee = this.employee(chat)
    if (!employee || employee.bot.paused) {
      return refused('This tool works only in a chat of an active employee.')
    }
    if (!(await this.ports.isOn())) {
      return refused(ENTRANCE_OFF_WORDS)
    }
    const answer = await this.tickets.call({
      ...chat,
      tool: name,
      args,
      label: requestLabel(name, args),
      callerGone: signal,
      run: (own) =>
        this.ports.run({ employee, sessionId: chat.sessionId, tool: name, args, signal: own })
    })
    if (answer.kind === 'done') {
      return answer.result
    }
    if (answer.phase === 'sheet') {
      this.watchSheet(chat.sessionId)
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
