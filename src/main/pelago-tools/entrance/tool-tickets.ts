// The requests an employee has open at the tool entrance. Antigravity cuts a call after 180 s and Codex after
// 300 s, whatever the server reports meanwhile, and Codex then sends the same request again by itself. So a call is
// answered in time, the work goes on here, the same request joins it, and its end is delivered into the chat.
import { createHash, randomUUID } from 'node:crypto'
import type { PelagoEmployeeToolRunResult } from '../../../shared/ztc-bots/pelago-employee-tool-contract'
import type { ToolEntranceTool } from '../../../shared/ztc-bots/pelago-tool-entrance'

/** `sheet`: it waits for a yes and nothing was done yet; `working`: it may have begun; `settled`: its result is known. */
export type ToolTicketPhase = 'sheet' | 'working' | 'settled'

export type ToolTicketRow = {
  ticketId: string
  botId: string
  sessionId: string
  tool: string
  /** What was asked, short, for the message that brings the result. */
  label: string
  phase: ToolTicketPhase
  resultText: string | null
  isError: boolean
  createdAt: number
}

export type ToolTicketStore = {
  save: (row: ToolTicketRow) => Promise<unknown>
  markDelivered: (ticketId: string) => Promise<unknown>
}

export type ToolCallAnswer =
  | { kind: 'done'; result: PelagoEmployeeToolRunResult }
  | { kind: 'waiting'; ticketId: string; phase: 'sheet' | 'working'; joined: boolean }

export type ToolTicketCall = {
  botId: string
  sessionId: string
  tool: ToolEntranceTool
  args: Record<string, unknown>
  label: string
  /** The engine hung up: its turn was stopped, or it is gone. */
  callerGone: AbortSignal
  run: (signal: AbortSignal) => Promise<PelagoEmployeeToolRunResult>
}

type Ticket = {
  row: ToolTicketRow
  key: string
  controller: AbortController
  settled: Promise<PelagoEmployeeToolRunResult>
  /** Calls of the engine that wait for the result right now. */
  waiting: number
  /** Its call was answered with "waits"; the result has to come into the chat. */
  isDeferred: boolean
  isStopped: boolean
}

/** Work that goes on after its turn and that no call waits for: `run` settles with its outcome. */
export type FollowedWork = Pick<ToolTicketCall, 'botId' | 'sessionId' | 'label' | 'run'> & {
  /** Names it within its chat. */
  id: string
  tool: string
  startedAt: number
}

const STOPPED: PelagoEmployeeToolRunResult = { text: 'Stopped before it was done.', isError: true }
const MAX_KEPT_RESULT_CHARS = 60_000
const PICTURE_NOT_SENT =
  '\n[Pelago: a message cannot carry the picture. Call the tool once more to see it.]'

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical)
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([name, entry]) => [name, canonical(entry)])
    )
  }
  return value
}

const requestKey = (call: Pick<ToolTicketCall, 'sessionId' | 'tool' | 'args'>): string =>
  createHash('sha256')
    .update(JSON.stringify([call.sessionId, call.tool, canonical(call.args)]))
    .digest('hex')

export class ToolTickets {
  private readonly open = new Map<string, Ticket>()

  constructor(
    private readonly ports: {
      store: ToolTicketStore
      /** A sheet of this chat waits for an answer. */
      hasOpenSheet: (sessionId: string) => boolean
      /** The result of a request whose call was already answered is there. */
      onDeferredSettled: (row: ToolTicketRow) => void
      /** A request is no longer open: delivered, answered in its call, or stopped. */
      onClosed?: () => void
      /** Below the shortest limit of the engines (180 s), with room for the way back. */
      answerWithinMs: number
    }
  ) {}

  /** This very request is open, or its result has not reached the employee yet. */
  isOpen(request: Pick<ToolTicketCall, 'sessionId' | 'tool' | 'args'>): boolean {
    return this.open.has(requestKey(request))
  }

  /** Open until its outcome has reached the employee, as a request whose call was already answered. */
  follow(work: FollowedWork): string {
    const key = `${work.sessionId} ${work.tool} ${work.id}`
    const ticket = this.open.get(key) ?? this.start(work, key, work.startedAt)
    if (!ticket.isDeferred) {
      ticket.isDeferred = true
      void this.save(ticket.row)
    }
    return ticket.row.ticketId
  }

  async call(call: ToolTicketCall): Promise<ToolCallAnswer> {
    const key = requestKey(call)
    const known = this.open.get(key)
    const ticket = known ?? this.start(call, key)
    ticket.waiting += 1
    let timer: NodeJS.Timeout | undefined
    let onGone: (() => void) | undefined
    try {
      const outcome = await Promise.race([
        ticket.settled,
        new Promise<'late'>((resolve) => {
          timer = setTimeout(() => resolve('late'), this.ports.answerWithinMs)
          timer.unref?.()
        }),
        new Promise<'gone'>((resolve) => {
          onGone = () => resolve('gone')
          if (call.callerGone.aborted) {
            onGone()
          } else {
            call.callerGone.addEventListener('abort', onGone, { once: true })
          }
        })
      ])
      if (outcome === 'gone') {
        // Nobody was told that it goes on, so a hung-up call ends its work as a stopped command does.
        if (ticket.waiting === 1 && !ticket.isDeferred) {
          this.stop(ticket)
        }
        return { kind: 'done', result: STOPPED }
      }
      if (outcome === 'late') {
        const phase = this.phaseOf(ticket)
        ticket.isDeferred = true
        ticket.row = { ...ticket.row, phase }
        // Saved before the engine hears of it: a restart may then neither lose nor repeat the request.
        await this.save(ticket.row)
        return { kind: 'waiting', ticketId: ticket.row.ticketId, phase, joined: known !== undefined }
      }
      if (ticket.isDeferred) {
        // Asked again before its message went out: this answer brings the result, so no message has to.
        await this.delivered(ticket.row.ticketId)
      }
      return { kind: 'done', result: outcome }
    } finally {
      clearTimeout(timer)
      if (onGone) {
        call.callerGone.removeEventListener('abort', onGone)
      }
      ticket.waiting -= 1
    }
  }

  /** The chat's request goes on, or its result is on the way: its work is not over when the turn is. */
  hasOpen(sessionId: string): boolean {
    return [...this.open.values()].some((ticket) => ticket.row.sessionId === sessionId)
  }

  openSessions(): string[] {
    return [...new Set([...this.open.values()].map((ticket) => ticket.row.sessionId))]
  }

  /** The chat's requests whose result has not reached the employee. */
  openOf(sessionId: string): ToolTicketRow[] {
    return [...this.open.values()]
      .map((ticket) => ticket.row)
      .filter((row) => row.sessionId === sessionId)
  }

  /** Results no call and no message brought to the employee yet. */
  undelivered(sessionId: string): ToolTicketRow[] {
    return [...this.open.values()]
      .map((ticket) => ticket.row)
      .filter((row) => row.sessionId === sessionId && row.phase === 'settled')
  }

  async delivered(ticketId: string): Promise<void> {
    for (const [key, ticket] of this.open) {
      if (ticket.row.ticketId === ticketId) {
        this.open.delete(key)
      }
    }
    this.ports.onClosed?.()
    await this.ports.store.markDelivered(ticketId).catch(warn)
  }

  /** The owner stopped the chat, or the employee is gone: its work ends and nothing is delivered. */
  stopWhere(matches: (row: ToolTicketRow) => boolean): number {
    const stopped = [...this.open.values()].filter((ticket) => matches(ticket.row))
    for (const ticket of stopped) {
      this.stop(ticket)
      if (ticket.isDeferred) {
        void this.ports.store.markDelivered(ticket.row.ticketId).catch(warn)
      }
    }
    return stopped.length
  }

  /** The chat's sheet was answered: from now on the work may have begun. */
  async sheetClosed(sessionId: string): Promise<void> {
    for (const ticket of this.open.values()) {
      if (ticket.isDeferred && ticket.row.sessionId === sessionId && ticket.row.phase === 'sheet') {
        ticket.row = { ...ticket.row, phase: 'working' }
        await this.save(ticket.row)
      }
    }
  }

  /** "Nothing was done yet" is said only when it is certain: the chat's one open request, and a sheet is up. */
  private phaseOf(ticket: Ticket): 'sheet' | 'working' {
    const others = [...this.open.values()].filter(
      (other) =>
        other !== ticket &&
        other.row.sessionId === ticket.row.sessionId &&
        other.row.phase !== 'settled'
    )
    return others.length === 0 && this.ports.hasOpenSheet(ticket.row.sessionId) ? 'sheet' : 'working'
  }

  private start(call: Pick<FollowedWork, 'botId' | 'sessionId' | 'tool' | 'label' | 'run'>, key: string, createdAt = Date.now()): Ticket {
    const controller = new AbortController()
    const ticket: Ticket = {
      row: {
        ticketId: `T-${randomUUID().replaceAll('-', '').slice(0, 12)}`,
        botId: call.botId,
        sessionId: call.sessionId,
        tool: call.tool,
        label: call.label,
        phase: 'working',
        resultText: null,
        isError: false,
        createdAt
      },
      key,
      controller,
      settled: Promise.resolve(STOPPED),
      waiting: 0,
      isDeferred: false,
      isStopped: false
    }
    this.open.set(key, ticket)
    ticket.settled = call
      .run(controller.signal)
      .catch((error: unknown) => ({
        text: error instanceof Error ? error.message : String(error),
        isError: true
      }))
      .then((result) => this.end(ticket, result))
    return ticket
  }

  private async end(
    ticket: Ticket,
    result: PelagoEmployeeToolRunResult
  ): Promise<PelagoEmployeeToolRunResult> {
    if (ticket.isStopped) {
      return STOPPED
    }
    if (!ticket.isDeferred) {
      this.forget(ticket)
      return result
    }
    // Kept until it reached the employee, so the same request finds it instead of running again.
    ticket.row = {
      ...ticket.row,
      phase: 'settled',
      resultText: `${result.text.slice(0, MAX_KEPT_RESULT_CHARS)}${result.images?.length ? PICTURE_NOT_SENT : ''}`,
      isError: result.isError
    }
    await this.save(ticket.row)
    if (ticket.waiting === 0 && !ticket.isStopped) {
      this.ports.onDeferredSettled(ticket.row)
    }
    return result
  }

  private stop(ticket: Ticket): void {
    ticket.isStopped = true
    this.forget(ticket)
    ticket.controller.abort()
  }

  private forget(ticket: Ticket): void {
    if (this.open.get(ticket.key) === ticket) {
      this.open.delete(ticket.key)
    }
    this.ports.onClosed?.()
  }

  private async save(row: ToolTicketRow): Promise<void> {
    await this.ports.store.save(row).catch(warn)
  }
}

function warn(error: unknown): void {
  console.warn('[tool-entrance] an open request could not be saved', error)
}
