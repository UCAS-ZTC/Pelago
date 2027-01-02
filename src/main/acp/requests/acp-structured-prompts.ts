// Claim requests through journal commit before replying so competing clients cannot answer twice.

import type { AgentSessionPromptResponse } from '../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import {
  AgentSessionPromptAnswerRejectedError,
  AgentSessionPromptUnavailableError
} from '../../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import type { AcpRequestPresentation } from '../acp-dialects/acp-dialect'
import { AcpRpcError } from '../transport/acp-errors'
import {
  RequestPermissionResponseSchema,
  type RequestPermissionRequest
} from '../generated/acp-protocol.generated'
import { readAcpPermissionRequest } from '../protocol/acp-permission-requests'
import { AcpSessionPermissionAllowlist } from './acp-session-permission-allowlist'
import { ACP_FORM_ELICITATION_METHOD } from './acp-form-elicitation'
import { tryRouteAcpEmployeeQuestion } from './acp-employee-question-bridge'
import { acpUrlElicitationPresentation, isAcpUrlElicitation } from './acp-url-elicitation'
import type { AcpRequestContext } from '../transport/acp-json-rpc-peer'
import type { AcpStructuredLane } from '../journal/acp-structured-lane'
import type { AcpRefusalContinuation } from '../turns/acp-refusal-continuation'
import type { AcpEmptyAnswerGuard } from '../turns/acp-empty-answer-continuation'
import type { AcpInputHold } from '../turns/acp-input-hold'
import type { AcpEmployeeActions } from './acp-employee-actions'

type OpenRequest = {
  key: string
  presentation: AcpRequestPresentation
  /** Protocol cancellation can answer permissions immediately, even while a claim is saved. */
  permission: boolean
  /** Parsed permission request retained to isolate `allow_always` into Pelago's session allowlist. */
  permissionRequest?: RequestPermissionRequest
  signal: AbortSignal
  claimed: boolean
  /** Deferred withdrawal applies if the claimed answer fails to save. */
  withdrawing: boolean
  settle: (reply: unknown) => void
}

export class AcpStructuredPrompts {
  private readonly open = new Map<string, OpenRequest>()
  readonly sessionAllowlist = new AcpSessionPermissionAllowlist()
  /** Requests the host answers itself; the agent waits as it does for a card. */
  private readonly reviews = new Set<AbortController>()

  constructor(
    private readonly lane: () => AcpStructuredLane | null,
    /** Allows interactive requests and content from requests that settled immediately. */
    private readonly admits: () => boolean,
    /** Present for an employee's chat, whose requests the company's rules answer. */
    readonly employeeActions?: AcpEmployeeActions,
    /** Present on dialects that continue a turn after a permission refusal ends it silently. */
    readonly refusalContinuation?: AcpRefusalContinuation,
    /** Observes non-text deliverables and empty completions on this ACP session. */
    readonly emptyAnswerGuard?: AcpEmptyAnswerGuard,
    /** Present on dialects that refuse another prompt while one of these requests is open. */
    readonly inputHold?: AcpInputHold
  ) {}

  get size(): number {
    return this.open.size + this.reviews.size
  }

  /** Holds the agent while the host decides; Stop and teardown end it as they end a card. */
  async underReview<T>(
    agentSignal: AbortSignal,
    decide: (signal: AbortSignal) => Promise<T>
  ): Promise<{ decided: T } | null> {
    const review = new AbortController()
    const signal = AbortSignal.any([agentSignal, review.signal])
    this.reviews.add(review)
    this.lane()?.agentTurn.awaitRequests(true)
    const withdrawn = new Promise<null>((resolve) =>
      signal.aborted
        ? resolve(null)
        : signal.addEventListener('abort', () => resolve(null), { once: true })
    )
    try {
      return await Promise.race([decide(signal).then((decided) => ({ decided })), withdrawn])
    } finally {
      this.reviews.delete(review)
      this.lane()?.agentTurn.awaitRequests(this.size > 0)
    }
  }

  handle(method: string, params: unknown, context: AcpRequestContext): Promise<unknown> {
    const lane = this.lane()
    // No session can show a sign-in page yet; cancelling lets the agent report that sign-in is needed.
    if (
      !lane &&
      context.id !== null &&
      method === ACP_FORM_ELICITATION_METHOD &&
      isAcpUrlElicitation(params)
    ) {
      return Promise.resolve(acpUrlElicitationPresentation(params).reply(null))
    }
    if (!lane || context.id === null) {
      throw new AcpRpcError(-32603, 'ACP request arrived with no session to show it')
    }
    const permissionRequest =
      method === 'session/request_permission'
        ? readAcpPermissionRequest(params, () => {}) ?? undefined
        : undefined
    if (permissionRequest && this.admits() && !context.signal.aborted) {
      const autoReply = this.sessionAllowlist.matchAutoApprove(permissionRequest)
      if (autoReply) {
        return Promise.resolve(autoReply)
      }
    }
    const translated = lane.translator.request(method, params, context.id)
    if (translated.settled) {
      if (this.admits()) {
        lane.apply(translated.events)
      }
      return Promise.resolve(translated.settled.reply)
    }
    if (translated.presentation && (!this.admits() || context.signal.aborted)) {
      // Reply cancelled without opening a card when nobody can answer.
      return Promise.resolve(translated.presentation.reply(null))
    }
    if (
      translated.presentation?.body.kind === 'question' &&
      this.employeeActions?.canAskDelegator
    ) {
      const presentation = translated.presentation
      return tryRouteAcpEmployeeQuestion({
        presentation,
        employeeActions: this.employeeActions,
        signal: context.signal,
        underReview: (agentSignal, decide) => this.underReview(agentSignal, decide)
      }).then((outcome) => {
        if (outcome.handled) {
          return outcome.reply
        }
        if (!this.admits() || context.signal.aborted) {
          return presentation.reply(null)
        }
        return this.openPrompt(lane, method, permissionRequest, translated, context)
      })
    }
    return this.openPrompt(lane, method, permissionRequest, translated, context)
  }

  private openPrompt(
    lane: AcpStructuredLane,
    method: string,
    permissionRequest: RequestPermissionRequest | undefined,
    translated: ReturnType<AcpStructuredLane['translator']['request']>,
    context: AcpRequestContext
  ): Promise<unknown> {
    lane.apply(translated.events)
    const opened = translated.events.find((event) => event.type === 'request.open')
    if (!translated.presentation || opened?.type !== 'request.open') {
      throw new AcpRpcError(-32601, `Unsupported ACP client method: ${method}`)
    }
    const key = opened.request
    const presentation = translated.presentation
    if (presentation.body.kind === 'question') {
      this.emptyAnswerGuard?.noteQuestionPrompt()
    }
    return new Promise((resolve) => {
      const entry: OpenRequest = {
        key,
        presentation,
        permission: method === 'session/request_permission',
        ...(permissionRequest ? { permissionRequest } : {}),
        signal: context.signal,
        claimed: false,
        withdrawing: false,
        settle: (reply) => {
          if (this.open.get(key) === entry) {
            this.open.delete(key)
            this.lane()?.agentTurn.awaitRequests(this.size > 0)
          }
          resolve(reply)
        }
      }
      this.open.set(key, entry)
      lane.agentTurn.awaitRequests(true)
      // Unclaimed requests withdraw immediately; claimed answers finish their commit.
      context.signal.addEventListener(
        'abort',
        () => {
          if (this.open.get(key) === entry && !entry.claimed) {
            this.withdraw(entry)
          }
        },
        { once: true }
      )
    })
  }

  async answer(input: {
    itemId: string
    response: AgentSessionPromptResponse
    commit: () => Promise<void>
  }): Promise<void> {
    const entry = this.find(input.itemId)
    if (!entry) {
      throw new AgentSessionPromptUnavailableError(input.itemId)
    }
    let reply: unknown
    try {
      reply = entry.presentation.reply(input.response)
    } catch (error) {
      throw new AgentSessionPromptAnswerRejectedError(
        error instanceof Error ? error.message : String(error)
      )
    }
    entry.claimed = true
    try {
      await input.commit()
    } catch (error) {
      entry.claimed = false
      if (entry.signal.aborted || entry.withdrawing) {
        this.withdraw(entry)
      }
      throw error
    }
    let refusedApproval = false
    if (entry.permissionRequest) {
      const parsedReply = RequestPermissionResponseSchema.safeParse(reply)
      if (parsedReply.success) {
        reply = this.sessionAllowlist.recordAndSanitizeReply(
          entry.permissionRequest,
          parsedReply.data
        ).response
        if (
          entry.presentation.body.kind === 'approval' &&
          parsedReply.data.outcome.outcome === 'selected'
        ) {
          const chosenId = parsedReply.data.outcome.optionId
          const chosen = entry.permissionRequest.options.find(
            (option) => option.optionId === chosenId
          )
          refusedApproval = chosen?.kind === 'reject_once' || chosen?.kind === 'reject_always'
        }
      }
    }
    entry.settle(reply)
    if (refusedApproval && entry.permissionRequest && !entry.signal.aborted) {
      this.refusalContinuation?.notePermissionRefusal(entry.permissionRequest)
    }
    // Release the timeline's hold; withdrawal keeps the committed answer.
    const lane = this.lane()
    lane?.apply([
      { type: 'request.withdrawn', request: entry.key },
      // A URL request's completion that arrived before the answer was saved applies now.
      ...lane.translator.elicitations.answered(entry.key)
    ])
    if (entry.permission && entry.signal.aborted) {
      // Protocol cancellation already replied while the permission answer was being saved.
      throw new Error(`the agent stopped waiting for the answer to ${input.itemId}`)
    }
  }

  /** Cancel unclaimed requests; let claimed answers finish saving. */
  withdrawAll(): void {
    this.endReviews()
    for (const entry of this.open.values()) {
      if (entry.claimed) {
        entry.withdrawing = true
      } else {
        this.withdraw(entry)
      }
    }
  }

  private withdraw(entry: OpenRequest): void {
    entry.settle(entry.presentation.reply(null))
    this.lane()?.apply([{ type: 'request.withdrawn', request: entry.key }])
  }

  /** Clears all in-memory session-scoped tool permission grants for this ACP session. */
  revokeSessionPermissions(): number {
    return this.sessionAllowlist.revokeAll()
  }

  private endReviews(): void {
    for (const review of this.reviews) {
      review.abort()
    }
  }

  clear(): void {
    this.endReviews()
    this.open.clear()
    this.sessionAllowlist.revokeAll()
    this.lane()?.agentTurn.awaitRequests(false)
  }

  private find(itemId: string): OpenRequest | null {
    const lane = this.lane()
    if (!lane) {
      return null
    }
    for (const entry of this.open.values()) {
      if (!entry.claimed && lane.isRequestRow(itemId, entry.key)) {
        return entry
      }
    }
    return null
  }
}
