// Host-enforced read-only guard for ACP look-around sessions (Layer 2 permission answering +
// Layer 3 unasked tool-call watchdog). Never prompts the owner and never accepts `allow_always`.
import { realpath } from 'node:fs/promises'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { LOOK_AROUND_REFUSAL } from '../../bots/bot-look-around-policy'
import { recordLookAroundReadOnlyViolation } from '../../bots/bot-look-around-violation'
import type { EmployeeAction } from '../../employee-actions/employee-action'
import { pathsStayInside } from '../../employee-actions/employee-action-places'
import { pathInFolders } from '../../employee-actions/employee-shell-looks'
import type { DirectReadScope } from '../../pelago-direct/pelago-direct-plain-read'
import type {
  RequestPermissionRequest,
  RequestPermissionResponse,
  ToolCallUpdate
} from '../generated/acp-protocol.generated'
import type { AcpLaunchSpec } from '../launch/acp-launch-contract'
import type { AcpSessionEvent } from '../protocol/acp-session-events'
import type { AcpSessionRuntimeOptions } from '../protocol/acp-session-runtime-options'
import {
  mergeAcpCall,
  readAcpEmployeeAction,
  type AcpCallFacts
} from '../requests/acp-employee-action-reader'
import { AcpRpcError } from '../transport/acp-errors'
import type { AcpRequestContext } from '../transport/acp-json-rpc-peer'
import type { AcpRefusalInput } from '../turns/acp-refusal-continuation'
import { acpAgentName } from './acp-structured-agent-definitions'
import {
  evaluateLookAroundAction,
  hasToolOutput,
  isAcpLookAround,
  isPureThinkCall,
  isUnaskedWebRead,
  lookAroundCommandSyncPaths,
  pathsAllowedSynchronously,
  scopeForPlaces,
  type LookAroundActionDecision,
  type LookAroundReadScope
} from './acp-look-around-policy'
import { isAcpToolWork } from './acp-tool-free-run'

export {
  evaluateLookAroundAction,
  isAcpLookAround,
  type LookAroundActionDecision,
  type LookAroundReadScope
}

export const DEFAULT_UNASKED_GRACE_MS = 2_000

export type AcpLookAroundGuard = Required<
  Pick<AcpSessionRuntimeOptions, 'onPermission' | 'onRequest'>
> & {
  preloadScope: (signal?: AbortSignal) => Promise<void>
  observeEvent: (event: AcpSessionEvent) => void
  dispose: () => void
}

type AskedRecord = { decision: 'allow' | 'deny'; actionKey: string }
type TimerHandle = ReturnType<typeof setTimeout>

function denyPermission(request: RequestPermissionRequest): RequestPermissionResponse {
  const rejectOnce = request.options.find((option) => option.kind === 'reject_once')
  return rejectOnce
    ? {
        outcome: { outcome: 'selected', optionId: rejectOnce.optionId },
        _meta: { reason: LOOK_AROUND_REFUSAL }
      }
    : { outcome: { outcome: 'cancelled' }, _meta: { reason: LOOK_AROUND_REFUSAL } }
}

function normalizeUpdate(
  spec: Pick<AcpLaunchSpec, 'dialect'>,
  update: ToolCallUpdate
): ToolCallUpdate {
  return spec.dialect.normalizeToolUpdate?.(update) ?? update
}

export function createAcpLookAroundGuard(input: {
  sessionId: string
  folder: string
  /** See `AcpStructuredLaunch.ownOutputDir`: reading it again is no look outside. */
  ownOutputDir?: string
  spec: Pick<AcpLaunchSpec, 'agent' | 'dialect'>
  readScope?: (signal: AbortSignal) => Promise<DirectReadScope | null>
  onViolation: (reason: string) => void
  onRefusal?: (refusal: AcpRefusalInput) => void
  platform?: NodeJS.Platform
  unaskedGraceMs?: number
  scheduleTimer?: (callback: () => void, ms: number) => TimerHandle
  cancelTimer?: (handle: TimerHandle) => void
}): AcpLookAroundGuard {
  const calls = new BoundedMap<string, AcpCallFacts>({ maxEntries: 256 })
  const askedDecisions = new BoundedMap<string, AskedRecord>({ maxEntries: 256 })
  const unaskedTimers = new Map<string, TimerHandle>()
  const graceMs = input.unaskedGraceMs ?? DEFAULT_UNASKED_GRACE_MS
  const scheduleTimer = input.scheduleTimer ?? ((cb, ms) => setTimeout(cb, ms))
  const cancelTimer = input.cancelTimer ?? ((handle) => clearTimeout(handle))
  const fallbackScope: LookAroundReadScope = { launchDirectory: input.folder, actsForOwner: true }
  let cachedScope: LookAroundReadScope | null = null
  let violated = false
  let disposed = false

  const clearUnaskedTimer = (toolCallId: string): void => {
    const handle = unaskedTimers.get(toolCallId)
    if (handle !== undefined) {
      unaskedTimers.delete(toolCallId)
      cancelTimer(handle)
    }
  }

  const clearAllTimers = (): void => {
    for (const handle of unaskedTimers.values()) {
      cancelTimer(handle)
    }
    unaskedTimers.clear()
  }

  const resolveScope = async (signal?: AbortSignal): Promise<LookAroundReadScope> => {
    if (cachedScope) {
      return cachedScope
    }
    if (!input.readScope) {
      return (cachedScope = fallbackScope)
    }
    try {
      const resolved = await input.readScope(signal ?? new AbortController().signal)
      cachedScope = resolved
        ? { ...resolved, launchDirectory: resolved.launchDirectory ?? input.folder, actsForOwner: true }
        : fallbackScope
    } catch {
      cachedScope = fallbackScope
    }
    return cachedScope
  }

  const triggerViolation = (detail: string): void => {
    if (violated || disposed) {
      return
    }
    violated = true
    clearAllTimers()
    const reason = `Pelago stopped ${acpAgentName(input.spec.agent)} look-around: ${detail}`
    recordLookAroundReadOnlyViolation(input.sessionId, reason)
    input.onViolation(reason)
  }

  const verifyPathsAsync = (paths: readonly string[], scope: LookAroundReadScope, label: string): void => {
    if (paths.length === 0) {
      return
    }
    void pathsStayInside(paths, 'read', scopeForPlaces(scope))
      .then((inside) => {
        if (!inside) {
          triggerViolation(`unasked read escaped allowed folders (${label})`)
        }
      })
      .catch(() => triggerViolation(`unasked read could not be verified (${label})`))
  }

  /** By name now, and by its real place as soon as that is known. */
  const readsOwnOutput = (action: EmployeeAction, label: string): boolean => {
    const own = input.ownOutputDir
    if (!own || action.kind !== 'read' || !action.paths.every((path) => pathInFolders(path, own, [own]))) {
      return false
    }
    for (const path of action.paths) {
      void realpath(path).then(
        (real) => {
          if (pathInFolders(real, own, [own]) === null) {
            triggerViolation(`unasked read escaped allowed folders (${label})`)
          }
        },
        // Nothing there, so nothing was read.
        () => undefined
      )
    }
    return true
  }

  const handleUnaskedDisallowed = (
    toolCallId: string,
    update: ToolCallUpdate,
    action: EmployeeAction,
    label: string
  ): void => {
    if (update.status === 'completed' || hasToolOutput(update)) {
      clearUnaskedTimer(toolCallId)
      triggerViolation(`unasked ${action.kind} executed without permission (${label})`)
      return
    }
    // agy 1.6.x announces permission-gated calls as `in_progress` before `pending` +
    // `session/request_permission`; allow a short grace window before flagging a silent bypass.
    if (unaskedTimers.has(toolCallId)) {
      return
    }
    const handle = scheduleTimer(() => {
      unaskedTimers.delete(toolCallId)
      if (!violated && !disposed && !askedDecisions.has(toolCallId)) {
        triggerViolation(`unasked ${action.kind} did not request permission (${label})`)
      }
    }, graceMs)
    unaskedTimers.set(toolCallId, handle)
  }

  return {
    preloadScope: async (signal) => {
      await resolveScope(signal)
    },

    dispose: () => {
      disposed = true
      clearAllTimers()
    },

    onRequest: () => {
      throw new AcpRpcError(-32601, LOOK_AROUND_REFUSAL)
    },

    onPermission: async (
      request: RequestPermissionRequest,
      context: AcpRequestContext
    ): Promise<RequestPermissionResponse> => {
      const { toolCallId } = request.toolCall
      clearUnaskedTimer(toolCallId)
      if (violated || disposed || context.signal.aborted) {
        return denyPermission(request)
      }
      const normalized = normalizeUpdate(input.spec, request.toolCall)
      const facts = mergeAcpCall(calls.get(toolCallId), normalized)
      calls.set(toolCallId, facts)
      const action = readAcpEmployeeAction(facts)
      if (
        input.spec.dialect.request?.('session/request_permission', request)?.body.kind ===
        'question'
      ) {
        askedDecisions.set(toolCallId, { decision: 'deny', actionKey: 'question' })
        input.onRefusal?.({ toolCallId, facts, action, reason: LOOK_AROUND_REFUSAL })
        return denyPermission(request)
      }
      const scope = await resolveScope(context.signal)
      const verdict = await evaluateLookAroundAction(action, scope, input.platform)
      const actionKey = JSON.stringify(action)
      if (verdict.decision !== 'allow') {
        askedDecisions.set(toolCallId, { decision: 'deny', actionKey })
        input.onRefusal?.({ toolCallId, facts, action, reason: LOOK_AROUND_REFUSAL })
        return denyPermission(request)
      }
      // Never select `allow_always`; fail closed if the agent omits `allow_once`.
      const allowOnce = request.options.find((option) => option.kind === 'allow_once')
      if (!allowOnce) {
        askedDecisions.set(toolCallId, { decision: 'deny', actionKey })
        input.onRefusal?.({ toolCallId, facts, action, reason: LOOK_AROUND_REFUSAL })
        return denyPermission(request)
      }
      askedDecisions.set(toolCallId, { decision: 'allow', actionKey })
      return { outcome: { outcome: 'selected', optionId: allowOnce.optionId } }
    },

    observeEvent: (event: AcpSessionEvent): void => {
      if (violated || disposed) {
        return
      }
      if (event.kind !== 'known') {
        if (isAcpToolWork(event.raw.update)) {
          triggerViolation('unrecognized tool call update')
        }
        return
      }
      if (event.notification._meta?.isReplay === true) {
        return
      }
      const { update } = event.notification
      if (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') {
        return
      }
      const normalized = normalizeUpdate(input.spec, update)
      const facts = mergeAcpCall(calls.get(update.toolCallId), normalized)
      calls.set(update.toolCallId, facts)
      const asked = askedDecisions.get(update.toolCallId)
      const action = readAcpEmployeeAction(facts)
      const label = facts.title ?? facts.name ?? facts.kind ?? update.toolCallId
      if (asked?.decision === 'allow') {
        clearUnaskedTimer(update.toolCallId)
        if (JSON.stringify(action) !== asked.actionKey) {
          const scope = cachedScope ?? fallbackScope
          void evaluateLookAroundAction(action, scope, input.platform)
            .then((recheck) => {
              if (recheck.decision !== 'allow') {
                triggerViolation(`approved call changed to disallowed action (${label})`)
              }
            })
            .catch(() => triggerViolation(`approved call could not be re-verified (${label})`))
        }
        return
      }
      if (asked?.decision === 'deny') {
        clearUnaskedTimer(update.toolCallId)
        // After a refusal, agy emits a brief `in_progress` before `failed`; only completion or output violates.
        if (normalized.status === 'completed' || hasToolOutput(normalized)) {
          triggerViolation(`denied call continued executing (${label})`)
        }
        return
      }
      if (normalized.status === 'pending' || normalized.status === 'failed') {
        clearUnaskedTimer(update.toolCallId)
        return
      }
      if (isPureThinkCall(facts, action) || isUnaskedWebRead(action)) {
        clearUnaskedTimer(update.toolCallId)
        return
      }
      if (readsOwnOutput(action, label)) {
        clearUnaskedTimer(update.toolCallId)
        return
      }
      const scope = cachedScope ?? fallbackScope
      if (action.kind === 'read' && pathsAllowedSynchronously(action.paths, scope)) {
        clearUnaskedTimer(update.toolCallId)
        verifyPathsAsync(action.paths, scope, label)
        return
      }
      if (action.kind === 'command') {
        const commandPaths = lookAroundCommandSyncPaths(action, scope, input.platform)
        if (commandPaths !== null) {
          clearUnaskedTimer(update.toolCallId)
          verifyPathsAsync(commandPaths, scope, label)
          return
        }
      }
      handleUnaskedDisallowed(update.toolCallId, normalized, action, label)
    }
  }
}
