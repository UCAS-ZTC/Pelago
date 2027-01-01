// Tracks permission refusals within a Pelago turn for ACP dialects (Antigravity) that return
// `end_turn` silently after a rejection, and formats an internal continuation prompt so the model
// can proceed with remaining work or explain where things stand within the same open turn.
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { hasVisibleAnswerText } from '../../../shared/agent-session/lifecycle/empty-answer-guard'
import type { EmployeeAction } from '../../employee-actions/employee-action'
import { afterRefusalLines, refusalHeading, type RefusedStep, refusedStepLine } from '../../employee-actions/employee-refusal-words'
import type { AcpDialect } from '../acp-dialects/acp-dialect'
import type {
  PromptResponse,
  RequestPermissionRequest,
  ToolCallUpdate
} from '../generated/acp-protocol.generated'
import type { AcpSessionEvent } from '../protocol/acp-session-events'
import {
  mergeAcpCall,
  readAcpEmployeeAction,
  type AcpCallFacts
} from '../requests/acp-employee-action-reader'

export const MAX_REFUSAL_CONTINUATIONS = 5

export type AcpRefusalContinuationMode = 'chat' | 'look-around'

export type AcpRefusalRecord = {
  toolCallId: string
  facts: AcpCallFacts
  action: EmployeeAction
  reason?: string
  reasonFromPerson?: boolean
  byPerson?: boolean
  /** Nobody was asked; without either mark the chat's own card was answered. */
  byRules?: boolean
  /** It ran, and there is something to tell about it, even when the model has spoken since. */
  hasRun?: boolean
}

export type AcpRefusalInput = {
  toolCallId: string
  toolCall?: Partial<ToolCallUpdate>
  facts?: AcpCallFacts
  action?: EmployeeAction
  reason?: string
  reasonFromPerson?: boolean
  byPerson?: boolean
  /** Nobody was asked; without either mark the chat's own card was answered. */
  byRules?: boolean
  /** It ran, and there is something to tell about it, even when the model has spoken since. */
  hasRun?: boolean
}

export type AcpRefusalContinuationController = {
  beginTurn: (clientMessageId: string) => void
  clearTurn: () => void
  takeContinuation: (clientMessageId: string) => string | null
}

export type AcpRefusalContinuation = AcpRefusalContinuationController & {
  observeEvent: (event: AcpSessionEvent, isHistory?: boolean) => void
  noteRefusal: (input: AcpRefusalInput) => void
  notePermissionRefusal: (
    request: RequestPermissionRequest,
    reason?: string,
    reasonFromPerson?: boolean
  ) => void
}

const stepOf = (entry: AcpRefusalRecord): RefusedStep => ({
  ...entry,
  names: entry.facts,
  isPlainNo: !entry.byPerson && !entry.byRules
})

function formatRefusalItem(entry: AcpRefusalRecord): string {
  const step = stepOf(entry)
  return step.isPlainNo ? refusedStepLine(step) : `[Pelago: ${refusalHeading(step)}]\n${refusedStepLine(step)}`
}

/** Builds the English internal continuation prompt sent on the wire inside the same Pelago turn. */
export function buildRefusalContinuationPrompt(
  refusals: readonly AcpRefusalRecord[],
  mode: AcpRefusalContinuationMode
): string {
  const one = refusals.length === 1
  const header = refusals.every(({ byRules }) => byRules)
    ? `The ${one ? 'step' : 'steps'} below did not run:`
    : `The permission ${one ? 'request below was' : 'requests below were'} refused:`
  const items = refusals.map(formatRefusalItem)
  if (refusals.every(({ hasRun }) => hasRun)) {
    return ['This step ran. Something about it that you have to know:', ...items].join('\n')
  }
  if (mode === 'look-around') {
    return [
      header,
      ...items,
      '',
      'This look-around run is read-only. Do not try another way to perform the refused action.',
      'Turn that refused action into a suggestion instead, continue checking what you can read, and finish giving your next-step suggestions.'
    ].join('\n')
  }
  return [
    header,
    ...items,
    '',
    ...afterRefusalLines(refusals.map(stepOf))
  ].join('\n')
}

export function createAcpRefusalContinuation(input: {
  dialect: AcpDialect
  mode: AcpRefusalContinuationMode
  maxContinuations?: number
}): AcpRefusalContinuation {
  const maxContinuations = input.maxContinuations ?? MAX_REFUSAL_CONTINUATIONS
  const calls = new BoundedMap<string, AcpCallFacts>({ maxEntries: 256 })
  let activeClientMessageId: string | null = null
  let continuations = 0
  let pendingRefusals: AcpRefusalRecord[] = []
  let spokeAfterLastRefusal = false

  const normalize = (update: Partial<ToolCallUpdate>): Partial<ToolCallUpdate> => {
    if (!input.dialect.normalizeToolUpdate || !update.toolCallId) {
      return update
    }
    return input.dialect.normalizeToolUpdate({ ...update, toolCallId: update.toolCallId })
  }

  const noteRefusal = (entry: AcpRefusalInput): void => {
    if (activeClientMessageId === null) {
      return
    }
    const merged = entry.facts
      ? entry.facts
      : mergeAcpCall(calls.get(entry.toolCallId), entry.toolCall ? normalize(entry.toolCall) : {})
    calls.set(entry.toolCallId, merged)
    const action = entry.action ?? readAcpEmployeeAction(merged)
    const record: AcpRefusalRecord = {
      toolCallId: entry.toolCallId,
      facts: merged,
      action,
      ...(entry.reason ? { reason: entry.reason } : {}),
      ...(entry.reasonFromPerson ? { reasonFromPerson: true } : {}),
      ...(entry.byPerson ? { byPerson: true } : {}),
      ...(entry.byRules ? { byRules: true } : {}),
      ...(entry.hasRun ? { hasRun: true } : {})
    }
    const existing = pendingRefusals.findIndex((item) => item.toolCallId === entry.toolCallId)
    if (existing !== -1) {
      pendingRefusals[existing] = record
    } else {
      pendingRefusals.push(record)
    }
    spokeAfterLastRefusal = false
  }

  return {
    beginTurn: (clientMessageId) => {
      activeClientMessageId = clientMessageId
      continuations = 0
      pendingRefusals = []
      spokeAfterLastRefusal = false
    },

    clearTurn: () => {
      activeClientMessageId = null
      continuations = 0
      pendingRefusals = []
      spokeAfterLastRefusal = false
    },

    observeEvent: (event, isHistory = false) => {
      if (isHistory || event.kind !== 'known' || event.notification._meta?.isReplay === true) {
        return
      }
      const { update } = event.notification
      if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
        const normalized = normalize(update)
        calls.set(update.toolCallId, mergeAcpCall(calls.get(update.toolCallId), normalized))
        return
      }
      if (
        activeClientMessageId === null ||
        update.sessionUpdate !== 'agent_message_chunk' ||
        update.content.type !== 'text' ||
        !hasVisibleAnswerText(update.content.text)
      ) {
        return
      }
      if (input.dialect.providerRetry?.(update)) {
        return
      }
      const mapped = input.dialect.notification?.('session/update', event.notification, 0)
      if (mapped?.disposition === 'map' && (mapped.failure || mapped.end)) {
        return
      }
      // Once the model produces visible reply text after a refusal, those refusals are addressed.
      pendingRefusals = pendingRefusals.filter(({ hasRun }) => hasRun)
      spokeAfterLastRefusal = pendingRefusals.length === 0
    },

    noteRefusal,

    notePermissionRefusal: (request, reason, reasonFromPerson) => {
      noteRefusal({
        toolCallId: request.toolCall.toolCallId,
        toolCall: request.toolCall,
        ...(reason ? { reason } : {}),
        ...(reasonFromPerson ? { reasonFromPerson: true } : {})
      })
    },

    takeContinuation: (clientMessageId) => {
      if (
        activeClientMessageId !== clientMessageId ||
        pendingRefusals.length === 0 ||
        spokeAfterLastRefusal ||
        continuations >= maxContinuations
      ) {
        return null
      }
      const refused = pendingRefusals
      pendingRefusals = []
      spokeAfterLastRefusal = false
      continuations += 1
      return buildRefusalContinuationPrompt(refused, input.mode)
    }
  }
}

/** Decides whether an `end_turn` prompt reply should continue inside the same Pelago turn. */
export function takeAcpRefusalContinuation(input: {
  dialect?: AcpDialect
  controller?: AcpRefusalContinuationController
  clientMessageId: string
  result: PromptResponse
  hasFailure: boolean
  ineligible: boolean
}): string | null {
  if (
    input.dialect?.continueAfterRefusal !== true ||
    !input.controller ||
    input.result.stopReason !== 'end_turn' ||
    input.ineligible ||
    input.hasFailure ||
    input.dialect.hookBlock?.(input.result._meta)
  ) {
    return null
  }
  return input.controller.takeContinuation(input.clientMessageId)
}
