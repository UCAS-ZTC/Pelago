// A turn that stands still for ever. A message sent into a running turn of Antigravity is read with the next step of its
// model. A no ends the run before that step: agy answers the prompt of a message it has read a few hundredths of a second
// later, but for one it has not read it writes "IDLE while 1 of the turn's 2 user inputs are still to arrive; waiting for
// the turn's run" into its log and waits for a run that nobody begins; a cancel does not end that wait either. The turn is
// ended here, and the messages go into the next turn of the same chat, with the no.
import type { SessionUpdate } from '../generated/acp-protocol.generated'
import { ACP_STOP_GRACE_MS } from '../session/acp-structured-session-adapter-deps'
import { acpPromptTurnId } from '../timeline/acp-prompt-turns'
import { isModelAtWork } from './acp-input-hold'
import type { AcpSteerCancel } from './acp-steer-cancel'
import type { AcpInFlightTurn } from './acp-structured-turn-settlement'
import type { AcpStructuredTurnsDeps, AcpTurnSend } from './acp-turn-dispatch-contract'

/** agy took 12 and 17 ms from the no to that line, both times it was seen. After a no neither the model nor a command of
 *  the run is at work that could be slow. */
export const ACP_STALLED_AFTER_NO_MS = 6_000
/** Something of the model came after the no all the same: then only so long a silence says that nothing more comes. */
const SILENT_AFTER_NO_MS = 10 * 60_000

type Flight = {
  readonly active: AcpInFlightTurn | null
  takeSteering: () => string | null
  endUnread: (entry: AcpInFlightTurn, failure?: string) => void
}

export class AcpStalledTurn {
  /** Sent into the run, oldest first, and not known to be read. */
  private unread: { id: string; hasStepEnded: boolean }[] = []
  private timer: ReturnType<typeof setTimeout> | null = null
  private ending: AcpInFlightTurn | null = null
  private failure: string | undefined

  constructor(
    private readonly ctx: {
      deps: AcpStructuredTurnsDeps
      steerCancel: Pick<AcpSteerCancel<AcpTurnSend>, 'recycle'>
      giveBack: (clientMessageId: string) => void
      isOver: () => boolean
      flight: () => Flight
    }
  ) {}

  get isEnding(): boolean {
    return this.ending !== null
  }

  joined(clientMessageId: string): void {
    this.unread.push({ id: clientMessageId, hasStepEnded: false })
  }

  refused(clientMessageId: string): void {
    this.unread = this.unread.filter(({ id }) => id !== clientMessageId)
  }

  observe(update: SessionUpdate): void {
    if (update.sessionUpdate === 'usage_update') {
      // Each step of the model ends with one; what it says after that it says with the messages in hand.
      for (const message of this.unread) {
        message.hasStepEnded = true
      }
    } else if (update.sessionUpdate !== 'tool_call' && isModelAtWork(update)) {
      this.unread = this.unread.filter(({ hasStepEnded }) => !hasStepEnded)
    }
    if (isModelAtWork(update) && this.timer && !this.ending) {
      this.lookAfter(SILENT_AFTER_NO_MS)
    }
  }

  answeredNo(): void {
    if (this.unread.length > 0 && !this.ending) {
      this.lookAfter(ACP_STALLED_AFTER_NO_MS)
    }
  }

  /** The running prompt was answered. One that only made way for the next keeps what was sent into the run. */
  promptEnded(hasNext: boolean): void {
    if (!hasNext) {
      this.clear()
    }
  }

  /** True when this answer is the end of a turn that is being ended here. */
  takes(entry: AcpInFlightTurn): boolean {
    if (!this.owns(entry)) {
      return false
    }
    this.end(entry)
    return true
  }

  clear(): void {
    this.disarm()
    this.unread = []
    this.ending = null
  }

  private lookAfter(ms: number): void {
    this.arm(ms, () => this.look())
  }

  private look(): void {
    const entry = this.ctx.flight().active
    if (!entry || this.ctx.isOver() || this.unread.length === 0) {
      return
    }
    if (this.isAtWork(entry)) {
      // A command goes on and wakes the model when it ends, however long it takes.
      this.lookAfter(ACP_STALLED_AFTER_NO_MS)
      return
    }
    void this.handOn(entry)
  }

  private isAtWork(entry: AcpInFlightTurn): boolean {
    const { deps } = this.ctx
    const { ownership, backgroundTasks, subagents } = deps.lane.translator
    return (
      deps.inputHold?.isAsking === true ||
      deps.hasPendingPrompts?.() === true ||
      ownership.tools.running(acpPromptTurnId(entry.send.clientMessageId)) ||
      backgroundTasks.leftRunning().length > 0 ||
      subagents.openIds.length > 0
    )
  }

  private async handOn(entry: AcpInFlightTurn): Promise<void> {
    const { deps } = this.ctx
    this.ending = entry
    this.failure = undefined
    const notTaken = this.ctx.flight().takeSteering()
    if (notTaken !== null) {
      this.ctx.giveBack(notTaken)
      this.refused(notTaken)
    }
    try {
      // Saved before anything ends, so that the end of this turn is never taken for the end of the work.
      await deps.keepUnread?.({
        clientMessageIds: this.unread.map(({ id }) => id),
        refused: deps.refusalContinuation?.takeContinuation(entry.send.clientMessageId) ?? null
      })
    } catch (error) {
      deps.onKeepUnreadFailed?.(error)
      this.failure = `${deps.agentName} stopped after a refused request and did not read what was added.`
    }
    if (!this.owns(entry)) {
      return
    }
    void deps.connection.cancel().catch(() => undefined)
    this.arm(Math.max(0, deps.cancelGraceMs ?? ACP_STOP_GRACE_MS), () => {
      if (this.owns(entry)) {
        deps.connection.retireSharedServer?.()
        this.ctx.steerCancel.recycle(() => this.end(entry))
      }
    })
  }

  private owns(entry: AcpInFlightTurn): boolean {
    return this.ending === entry && this.ctx.flight().active === entry && !this.ctx.isOver()
  }

  private end(entry: AcpInFlightTurn): void {
    const { failure } = this
    this.clear()
    this.ctx.flight().endUnread(entry, failure)
  }

  private arm(ms: number, then: () => void): void {
    this.disarm()
    this.timer = setTimeout(() => {
      this.timer = null
      then()
    }, ms)
    this.timer.unref?.()
  }

  private disarm(): void {
    clearTimeout(this.timer ?? undefined)
    this.timer = null
  }
}
