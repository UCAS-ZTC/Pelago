// When an agent takes no further prompt although its turn runs. Antigravity refuses one while a request of its own waits
// for an answer, and never reads one that reaches it while it ends its run after a no. Until then the message waits with
// whoever has it, which for a chat is the host's queue: it is kept there over a restart too.
import type {
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionUpdate
} from '../generated/acp-protocol.generated'
import type { AcpSessionEvent } from '../protocol/acp-session-events'

/** Only for a refusal whose request never shows here, or a no that no end follows: then it is tried again. */
const TRY_AGAIN_MS = 1_000
const TRY_AGAIN_MAX_MS = 30_000
const NO_END_AFTER_NO_MS = 10_000

export type AcpInputHoldListener = {
  /** Whether a no in this session ends the running prompt; one of a sub-agent's ends only that. */
  endsWithNo: (sessionId: string) => boolean
  onFree: () => void
  onNo: () => void
  onUpdate: (update: SessionUpdate) => void
}

/** The model itself says or does something: its run goes on. */
export const isModelAtWork = (update: SessionUpdate): boolean =>
  update.sessionUpdate === 'agent_message_chunk' ||
  update.sessionUpdate === 'agent_thought_chunk' ||
  update.sessionUpdate === 'tool_call'

const isYes = (request: RequestPermissionRequest, response: RequestPermissionResponse): boolean => {
  const { outcome } = response
  return (
    outcome.outcome === 'selected' &&
    request.options.find((option) => option.optionId === outcome.optionId)?.kind.startsWith('allow') === true
  )
}

const isPromise = <T>(value: T | Promise<T>): value is Promise<T> => value instanceof Promise

export class AcpInputHold {
  private open = 0
  private isEndingAfterNo = false
  private wasRefused = false
  private tryAgainMs = TRY_AGAIN_MS
  private timer: ReturnType<typeof setTimeout> | null = null
  private isTelling = false
  private listener: AcpInputHoldListener | null = null

  get held(): boolean {
    return this.open > 0 || this.isEndingAfterNo || this.wasRefused
  }

  /** A question of the agent is open. */
  get isAsking(): boolean {
    return this.open > 0
  }

  bind(listener: AcpInputHoldListener): void {
    this.listener = listener
  }

  /** From the agent's question until Pelago has answered it. */
  async until<T>(answer: Promise<T>): Promise<T> {
    this.open += 1
    try {
      return await answer
    } finally {
      this.open -= 1
      if (this.open === 0) {
        // What it refused because of this question it takes now.
        this.wasRefused = false
      }
      this.changed()
    }
  }

  permission(
    request: RequestPermissionRequest,
    answer: RequestPermissionResponse | Promise<RequestPermissionResponse>,
    isQuestion: boolean
  ): RequestPermissionResponse | Promise<RequestPermissionResponse> {
    const answered = (response: RequestPermissionResponse): RequestPermissionResponse => {
      if (!isQuestion && !isYes(request, response) && this.listener?.endsWithNo(request.sessionId)) {
        this.isEndingAfterNo = true
        this.wait(NO_END_AFTER_NO_MS)
        this.listener.onNo()
      }
      return response
    }
    return isPromise(answer) ? this.until(answer.then(answered)) : answered(answer)
  }

  /** The agent refused a prompt because of a question, which may still be on its way to Pelago. */
  refusedPrompt(): void {
    this.wasRefused = true
    this.wait(this.tryAgainMs)
    this.tryAgainMs = Math.min(this.tryAgainMs * 2, TRY_AGAIN_MAX_MS)
  }

  /** The running prompt was answered, so the next one is an ordinary one. */
  promptEnded(): void {
    this.isEndingAfterNo = false
    this.wasRefused = false
    this.tryAgainMs = TRY_AGAIN_MS
    this.changed()
  }

  observe(event: AcpSessionEvent, isHistory: boolean): void {
    if (isHistory || event.kind !== 'known' || event.notification._meta?.isReplay === true) {
      return
    }
    const { update } = event.notification
    this.listener?.onUpdate(update)
    if (this.isEndingAfterNo && isModelAtWork(update)) {
      this.isEndingAfterNo = false
      this.changed()
    }
  }

  dispose(): void {
    this.listener = null
    clearTimeout(this.timer ?? undefined)
    this.timer = null
  }

  private wait(ms: number): void {
    clearTimeout(this.timer ?? undefined)
    this.timer = setTimeout(() => {
      this.timer = null
      this.isEndingAfterNo = false
      this.wasRefused = false
      this.changed()
    }, ms)
    this.timer.unref?.()
  }

  /** Told a moment later: the answer that ends the wait is written to the agent first. */
  private changed(): void {
    if (this.held || this.isTelling) {
      return
    }
    clearTimeout(this.timer ?? undefined)
    this.timer = null
    this.isTelling = true
    setImmediate(() => {
      this.isTelling = false
      if (!this.held) {
        this.listener?.onFree()
      }
    })
  }
}
