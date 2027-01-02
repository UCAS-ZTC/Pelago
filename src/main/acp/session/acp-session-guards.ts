// Session-scoped request and guard wiring for an acquired ACP child: look-around guard, employee
// action rules, interactive prompts, and refusal-continuation observation.
import type { InitializeResponse } from '../generated/acp-protocol.generated'
import type { AcpStructuredConnection } from '../process/acp-structured-connection'
import type { AcpStructuredLane } from '../journal/acp-structured-lane'
import type { AcpStructuredLaunch } from '../launch/acp-structured-launch-resolution'
import type { AcpStructuredOptions } from '../options/acp-structured-options'
import type { AcpSessionEvent } from '../protocol/acp-session-events'
import { AcpEmployeeActions } from '../requests/acp-employee-actions'
import { AcpStructuredPrompts } from '../requests/acp-structured-prompts'
import { acpNoModelSelected } from '../turns/acp-model-command'
import { createAcpEmptyAnswerGuard } from '../turns/acp-empty-answer-continuation'
import { createAcpRefusalContinuation } from '../turns/acp-refusal-continuation'
import { AcpInputHold } from '../turns/acp-input-hold'
import { AcpStructuredTurns } from '../turns/acp-structured-turns'
import type { AcpStructuredTurnsDeps } from '../turns/acp-turn-dispatch-contract'
import {
  createAcpLookAroundGuard,
  isAcpLookAround,
  type AcpLookAroundGuard
} from './acp-look-around-guard'
import type { AcpSessionLaneSlot } from './acp-session-lane-slot'
import type { AcpStructuredSessionAdapterDeps } from './acp-structured-session-adapter-deps'
import * as childState from './children/acp-structured-child'

export async function createAcpSessionGuards(input: {
  sessionId: string
  launch: AcpStructuredLaunch
  deps: AcpStructuredSessionAdapterDeps
  signal?: AbortSignal
  slot: AcpSessionLaneSlot
  getSession: () => childState.AcpStructuredChild | null
  interrupt: (sessionId: string, reason: string) => void
}): Promise<{
  lookAroundGuard: AcpLookAroundGuard | null
  prompts: AcpStructuredPrompts
  attach: (connection: Pick<AcpStructuredConnection, 'subscribe'>) => void
  dispose: () => void
}> {
  const { sessionId, launch, deps, signal, slot, getSession, interrupt } = input
  const { spec } = launch
  const emptyAnswerGuard = createAcpEmptyAnswerGuard({
    dialect: spec.dialect,
    silentWake: launch.readOnly !== undefined || Boolean(launch.toolFree)
  })
  const refusalContinuation =
    spec.dialect.continueAfterRefusal && !launch.toolFree
      ? createAcpRefusalContinuation({
          dialect: spec.dialect,
          mode: isAcpLookAround(launch) ? 'look-around' : 'chat'
        })
      : undefined
  const lookAroundGuard = isAcpLookAround(launch)
    ? createAcpLookAroundGuard({
        sessionId,
        folder: launch.cwd,
        spec,
        ...(deps.employeeActions?.readScope
          ? {
              readScope: (readSignal) =>
                deps.employeeActions!.readScope!({
                  sessionId,
                  folder: launch.cwd,
                  signal: readSignal
                })
            }
          : {}),
        ...(refusalContinuation
          ? { onRefusal: (refusal) => refusalContinuation.noteRefusal(refusal) }
          : {}),
        onViolation: (reason) => interrupt(sessionId, reason)
      })
    : null
  if (lookAroundGuard) {
    await lookAroundGuard.preloadScope(signal)
  }
  const inputHold = spec.dialect.refusesPromptWhileAsking ? new AcpInputHold() : undefined
  const prompts = new AcpStructuredPrompts(
    () => slot.lane,
    () => {
      const active = getSession()
      return childState.isAcpReadySession(active) && active.turns?.acceptsRequests === true
    },
    launch.readOnly || launch.toolFree
      ? undefined
      : deps.employeeActions &&
          new AcpEmployeeActions(
            deps.employeeActions,
            sessionId,
            launch.cwd,
            (refusal) => {
              refusalContinuation?.noteRefusal(refusal)
            }
          ),
    refusalContinuation,
    emptyAnswerGuard,
    inputHold
  )
  return {
    lookAroundGuard,
    prompts,
    attach: (connection) => {
      if (lookAroundGuard) {
        connection.subscribe((event: AcpSessionEvent) => lookAroundGuard.observeEvent(event))
      }
      if (refusalContinuation) {
        connection.subscribe((event: AcpSessionEvent) =>
          refusalContinuation.observeEvent(event, slot.reattaching || slot.lane === null)
        )
      }
      connection.subscribe((event: AcpSessionEvent) =>
        inputHold?.observe(event, slot.reattaching || slot.lane === null)
      )
      connection.subscribe((event: AcpSessionEvent) =>
        emptyAnswerGuard.observeEvent(event, slot.reattaching || slot.lane === null)
      )
    },
    dispose: () => {
      lookAroundGuard?.dispose()
      inputHold?.dispose()
    }
  }
}

/** Builds the session's turn controller, wiring refusal continuation and model-refusal detection. */
export function createAcpHandshakeTurns(input: {
  initialized: InitializeResponse
  startedSessionId: string
  resumed: boolean
  spec: AcpStructuredLaunch['spec']
  connection: AcpStructuredConnection
  prompts: AcpStructuredPrompts
  lane: AcpStructuredLane
  options: AcpStructuredOptions
  agentName: string
  now: () => number
  onSettled: AcpStructuredTurnsDeps['settle']
  onSessionLost: AcpStructuredTurnsDeps['sessionLost']
  deps: Pick<AcpStructuredSessionAdapterDeps, 'stopGraceMs' | 'onInputFree' | 'onWordsUnread' | 'logger'>
  sessionId: string
  onCancelTimeout?: AcpStructuredTurnsDeps['onCancelTimeout']
}): AcpStructuredTurns {
  const { spec, initialized, prompts, options, deps, sessionId } = input
  return new AcpStructuredTurns({
    steeringSessionId: spec.dialect.sessionSteering?.(initialized)
      ? input.startedSessionId
      : undefined,
    connection: input.connection,
    withdrawRequests: () => prompts.withdrawAll(),
    lane: input.lane,
    agentName: input.agentName,
    dialect: spec.dialect,
    compactCommand: spec.dialect.compactCommand,
    now: input.now,
    settle: input.onSettled,
    sessionLost: input.onSessionLost,
    keepSessionAfterLoss: (error) =>
      !input.resumed && spec.dialect.sessionLossNeedsResume?.(error) === true,
    cancelGraceMs: deps.stopGraceMs,
    onCancelTimeout: input.onCancelTimeout,
    inputHold: prompts.inputHold,
    onInputFree: () => deps.onInputFree?.(sessionId),
    keepUnread: async (unread) => {
      if (!deps.onWordsUnread) {
        throw new Error('nobody keeps the messages the agent did not read')
      }
      await deps.onWordsUnread({ sessionId, ...unread })
    },
    onKeepUnreadFailed: (error) =>
      deps.logger?.warn('messages the agent did not read could not be kept', {
        scope: 'acp-stalled-turn',
        sessionId,
        error
      }),
    modelRefusal: (error) => acpNoModelSelected(spec.dialect, options, error),
    refusalContinuation: prompts.refusalContinuation,
    emptyAnswer: prompts.emptyAnswerGuard,
    hasPendingPrompts: () => prompts.size > 0
  })
}
