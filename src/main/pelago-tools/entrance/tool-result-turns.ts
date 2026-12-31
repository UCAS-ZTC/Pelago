// A turn may end while one of its requests still waits for a yes. What was started with that turn (a scheduled run, a
// workflow's step) is then not over: the message that brings the result opens the turn it goes on in.
import { BoundedMap } from '../../../shared/collections/bounded-map'

export type ResultMessage = { sessionId: string; clientMessageId: string; fingerprint: string }

const MAX_SENT = 256

type Open = { sessionId: string; createdAt: number }

export class ToolResultTurns {
  /** Messages that opened a turn and that nobody followed yet, by request. */
  private readonly sent = new Map<string, Open & { message: ResultMessage }>()
  private readonly waiting = new Set<() => void>()
  /** The turns that ended with a request still open, by chat. */
  private readonly unfinishedTurns = new BoundedMap<string, string>({ maxEntries: 1_024 })

  constructor(
    private readonly open: {
      /** Open requests of the chat, those of an earlier run of the app included. */
      list: (sessionId: string) => readonly Open[]
      /** Settles once the requests an earlier run of the app left open are known. */
      ready: () => Promise<unknown>
    }
  ) {}

  /** The turn ended; told before anybody else hears of it. */
  turnEnded(sessionId: string, turnId: string): void {
    if (this.open.list(sessionId).length > 0) {
      this.unfinishedTurns.set(sessionId, turnId)
    }
  }

  /** Whether that turn ended only to wait for a request, so its end is no result. */
  isUnfinished(sessionId: string, turnId: string | undefined): boolean {
    return turnId !== undefined && this.unfinishedTurns.peek(sessionId) === turnId
  }

  messageSent(ticketId: string, request: Open, message: ResultMessage): void {
    this.sent.set(ticketId, { sessionId: request.sessionId, createdAt: request.createdAt, message })
    // Most are followed by nobody: only runs and steps ask.
    const [oldest] = this.sent.keys()
    if (this.sent.size > MAX_SENT && oldest !== undefined) {
      this.sent.delete(oldest)
    }
    this.changed()
  }

  /** A request was delivered, or ended without a message. */
  changed(): void {
    for (const wake of this.waiting) {
      wake()
    }
  }

  /** The message that brings the next result of a request made in the chat at or after `since`; null when none is open. */
  async next(sessionId: string, since: number): Promise<ResultMessage | null> {
    await this.open.ready().catch(() => undefined)
    const isMine = (request: Open): boolean =>
      request.sessionId === sessionId && request.createdAt >= since
    for (;;) {
      for (const [ticketId, sent] of this.sent) {
        if (isMine(sent)) {
          this.sent.delete(ticketId)
          return sent.message
        }
      }
      if (!this.open.list(sessionId).some(isMine)) {
        return null
      }
      await new Promise<void>((resolve) => {
        const wake = (): void => {
          this.waiting.delete(wake)
          resolve()
        }
        this.waiting.add(wake)
      })
    }
  }
}
