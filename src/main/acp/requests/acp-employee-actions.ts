// An employee's requests from an ACP agent, answered by the company's rules instead of a card in the chat, and
// the calls it made, for the employee's record.
import type { AgentChatPermissionChoice } from '../../../shared/agent-launch/permissions/agent-chat-permission-mode'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import type { BuiltInEmployeeQuestionOutcome } from '../../bots/pelago-org/pelago-delegation-native-ask'
import type { EmployeeActionDesk } from '../../employee-actions/employee-action'
import { isPlainAnswer, TYPED_TEXT_REFUSAL } from '../../employee-actions/employee-typed-input'
import type {
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionUpdate
} from '../generated/acp-protocol.generated'
import type { AcpSessionEvent } from '../protocol/acp-session-events'
import { acpAgentName } from '../session/acp-structured-agent-definitions'
import type { AcpStructuredChild } from '../session/children/acp-structured-child'
import type { AcpRequestContext } from '../transport/acp-json-rpc-peer'
import type { AcpRefusalInput } from '../turns/acp-refusal-continuation'
import {
  acpCallFileChanges,
  type AcpCallFacts,
  mergeAcpCall,
  readAcpEmployeeAction
} from './acp-employee-action-reader'
import { outsideToolRefusal, readTaskUse, typedForRecord } from './acp-employee-own-tools'
import type { AcpStructuredPrompts } from './acp-structured-prompts'

type AskingChild = Pick<
  AcpStructuredChild,
  'sessionId' | 'acquisitionGeneration' | 'spec' | 'cwd' | 'permission' | 'lane' | 'prompts'
>

/** The narrower of what the person chose and what the agent runs under. */
function narrower(
  chosen: AgentChatPermissionChoice,
  running: AgentChatPermissionChoice
): AgentChatPermissionChoice {
  return chosen === 'ask' || chosen === 'own' ? chosen : running
}

function optionFor(
  request: RequestPermissionRequest,
  kind: 'allow_once' | 'reject_once'
): RequestPermissionResponse | null {
  const option = request.options.find((entry) => entry.kind === kind)
  return option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : null
}

export class AcpEmployeeActions {
  /** Calls that have not ended, by their id: a permission request names little more than the id. */
  private readonly calls = new BoundedMap<string, AcpCallFacts>({ maxEntries: 256 })
  /** Calls already reported as ended or replayed from history, so duplicate updates record once. */
  private readonly finished = new BoundedMap<string, true>({ maxEntries: 512 })
  /** What the agent last saw of each running program. */
  private readonly looks = new BoundedMap<string, AcpCallFacts>({ maxEntries: 64 })
  private readonly notTyped = new BoundedMap<string, true>({ maxEntries: 64 })

  constructor(
    private readonly desk: EmployeeActionDesk,
    private readonly sessionId: string,
    private readonly folder: string,
    private readonly onRefusal?: (refusal: AcpRefusalInput) => void
  ) {}

  /** `isHistory`: told again when a chat reopens. An open call is worth knowing then, an ended one is recorded. */
  observe(event: AcpSessionEvent, isHistory = false, turnId?: string | null): void {
    if (event.kind !== 'known') {
      return
    }
    const { update } = event.notification
    if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
      this.observeCall(update, isHistory || event.notification._meta?.isReplay === true, turnId)
    }
  }

  private observeCall(
    update: Extract<SessionUpdate, { sessionUpdate: 'tool_call' | 'tool_call_update' }>,
    isHistory: boolean,
    turnId?: string | null
  ): void {
    const known = this.calls.get(update.toolCallId)
    const facts = mergeAcpCall(known, update)
    if (update.status !== 'completed' && update.status !== 'failed') {
      this.calls.set(update.toolCallId, facts)
      return
    }
    this.calls.delete(update.toolCallId)
    if (this.finished.get(update.toolCallId)) {
      return
    }
    if (isHistory) {
      this.finished.set(update.toolCallId, true)
      return
    }
    // A bare `tool_call_update` whose start was never seen may be stale; a one-shot `tool_call` is self-contained.
    if ((known || update.sessionUpdate === 'tool_call') && this.desk.covers(this.sessionId)) {
      this.finished.set(update.toolCallId, true)
      this.noteTaskUse(update.toolCallId, facts, update.status === 'failed')
      const fileChanges = acpCallFileChanges(facts)
      const action = readAcpEmployeeAction(facts)
      this.desk.ended({
        sessionId: this.sessionId,
        ...(turnId !== undefined ? { turnId } : {}),
        callId: update.toolCallId,
        folder: this.folder,
        action,
        failed: update.status === 'failed',
        tell: (reason) =>
          this.onRefusal?.({ toolCallId: update.toolCallId, facts, action, reason, hasRun: true }),
        ...(fileChanges.length > 0 ? { fileChanges } : {})
      })
    }
  }

  private noteTaskUse(callId: string, facts: AcpCallFacts, failed: boolean): void {
    const use = readTaskUse(facts)
    if (!use || failed || this.notTyped.get(callId)) {
      return
    }
    if (use.typed === null) {
      this.looks.set(use.task, facts)
      return
    }
    const typed = typedForRecord(use, this.calls.values(), this.looks.get(use.task))
    this.looks.delete(use.task)
    if (typed) {
      this.desk.typed?.({ sessionId: this.sessionId, callId, folder: this.folder, ...typed })
    }
  }

  /** The answer about agy's own tools, which needs no person. Looking after a running program is free, and so is a
   *  short answer to it; an employee types nothing else and starts nothing that Pelago cannot stop, also with full
   *  access. Null when the request is about something else. */
  answerOwnTool(request: RequestPermissionRequest, isFullAccess: boolean): RequestPermissionResponse | null {
    const { toolCallId } = request.toolCall
    const facts = mergeAcpCall(this.calls.get(toolCallId), request.toolCall)
    const use = readTaskUse(facts)
    const outside = outsideToolRefusal(facts)
    const allow = (use || outside) && optionFor(request, 'allow_once')
    if (!allow) {
      return null
    }
    this.calls.set(toolCallId, facts)
    const isFreeText = use !== null && (use.typed === null || isPlainAnswer(use.typed) || isFullAccess)
    if (isFreeText || !this.desk.covers(this.sessionId)) {
      return allow
    }
    this.notTyped.set(toolCallId, true)
    this.onRefusal?.({
      toolCallId,
      facts,
      action: readAcpEmployeeAction(facts),
      reason: outside ?? TYPED_TEXT_REFUSAL
    })
    return optionFor(request, 'reject_once') ?? { outcome: { outcome: 'cancelled' } }
  }

  /** Whether this employee desk can intercept built-in ask-user prompts for delegations/workflows. */
  get canAskDelegator(): boolean {
    return typeof this.desk.askDelegator === 'function' && this.desk.covers(this.sessionId)
  }

  /** Routes a built-in ACP question prompt to the delegator/owner when inside an active delegation or workflow step. */
  askDelegator(
    question: string,
    options: readonly string[],
    signal: AbortSignal
  ): Promise<BuiltInEmployeeQuestionOutcome> {
    if (!this.desk.askDelegator || !this.desk.covers(this.sessionId)) {
      return Promise.resolve({ handled: false })
    }
    return this.desk.askDelegator({
      sessionId: this.sessionId,
      question,
      ...(options.length > 0 ? { options } : {}),
      signal
    })
  }

  /** The answer of the rules; null leaves the request to the chat's own card. */
  answer(
    request: RequestPermissionRequest,
    context: AcpRequestContext,
    child: AskingChild,
    running: AgentChatPermissionChoice
  ): Promise<RequestPermissionResponse | null> | null {
    const allow = optionFor(request, 'allow_once')
    if (!allow || !this.desk.covers(this.sessionId)) {
      return null
    }
    return this.decide(request, context, child, running, allow)
  }

  private async decide(
    request: RequestPermissionRequest,
    context: AcpRequestContext,
    child: AskingChild,
    running: AgentChatPermissionChoice,
    allow: RequestPermissionResponse
  ): Promise<RequestPermissionResponse | null> {
    const cancelled: RequestPermissionResponse = { outcome: { outcome: 'cancelled' } }
    const prompts: AcpStructuredPrompts = child.prompts
    const { toolCallId } = request.toolCall
    const facts = mergeAcpCall(this.calls.get(toolCallId), request.toolCall)
    this.calls.set(toolCallId, facts)
    const action = readAcpEmployeeAction(facts)
    const review = await prompts.underReview(context.signal, (signal) =>
      this.desk
        .answer({
          sessionId: this.sessionId,
          ...(child.spec.agent === 'antigravity' && request.sessionId
            ? { providerSessionId: request.sessionId }
            : {}),
          turnId: child.lane?.openTurnId ?? null,
          engine: acpAgentName(child.spec.agent),
          generation: child.acquisitionGeneration,
          callId: toolCallId,
          folder: this.folder,
          permission: narrower(child.permission, running),
          action,
          signal
        })
        .catch((error: unknown) => {
          console.warn('[employee-actions] a request could not be judged; the chat asks', error)
          return { kind: 'ask-in-chat' as const }
        })
    )
    if (review === null) {
      return cancelled
    }
    switch (review.decided.kind) {
      case 'allow':
        return allow
      case 'refuse':
        if (!review.decided.interrupted) {
          this.onRefusal?.({
            toolCallId,
            facts,
            action,
            reason: review.decided.reason,
            ...(review.decided.byPerson ? { byPerson: true } : { byRules: true }),
            ...(review.decided.reasonFromPerson ? { reasonFromPerson: true } : {})
          })
        }
        return optionFor(request, 'reject_once') ?? cancelled
      case 'ask-in-chat':
        return null
    }
  }
}
