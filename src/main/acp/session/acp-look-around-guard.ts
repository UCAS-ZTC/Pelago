// Host-enforced read-only guard for ACP look-around sessions (Layer 2 permission answering +
// Layer 3 unasked tool-call watchdog). Never prompts the owner and never accepts `allow_always`.
import { BoundedMap } from '../../../shared/collections/bounded-map'
import {
  codexCommandShells,
  LOOK_AROUND_REFUSAL,
  lookAroundShellDecision,
  type ReadOnlySessionMode
} from '../../bots/bot-look-around-policy'
import { recordLookAroundReadOnlyViolation } from '../../bots/bot-look-around-violation'
import type { EmployeeAction } from '../../employee-actions/employee-action'
import { pathsStayInside } from '../../employee-actions/employee-action-places'
import { pathInFolders } from '../../employee-actions/employee-shell-looks'
import {
  isProtectedDirectRead,
  type DirectReadScope
} from '../../pelago-direct/pelago-direct-plain-read'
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
import { acpAgentName } from './acp-structured-agent-definitions'
import { isAcpToolWork } from './acp-tool-free-run'

export type LookAroundReadScope = DirectReadScope & { launchDirectory: string }

export type LookAroundActionDecision =
  | { decision: 'allow' }
  | { decision: 'deny'; reason: string }

export type AcpLookAroundGuard = Required<
  Pick<AcpSessionRuntimeOptions, 'onPermission' | 'onRequest'>
> & {
  preloadScope: (signal?: AbortSignal) => Promise<void>
  observeEvent: (event: AcpSessionEvent) => void
}

type AskedRecord = { decision: 'allow' | 'deny'; actionKey: string }

export function isAcpLookAround(launch: {
  readOnly?: ReadOnlySessionMode
  toolFree?: unknown
}): boolean {
  return launch.readOnly === 'look-around' && !launch.toolFree
}

function allowedReadFolders(scope: LookAroundReadScope): string[] {
  return [
    scope.launchDirectory,
    ...(scope.writableAllowedDirs ?? []),
    ...(scope.readonlyAllowedDirs ?? []),
    ...(scope.subordinateHomes ?? []),
    ...(scope.sessionTempDirs ?? [])
  ]
}

function pathsAllowedSynchronously(
  paths: readonly string[],
  scope: LookAroundReadScope
): boolean {
  if (paths.length === 0) {
    return false
  }
  const folders = allowedReadFolders(scope)
  return paths.every(
    (rawPath) =>
      pathInFolders(rawPath, scope.launchDirectory, folders) !== null &&
      !isProtectedDirectRead(rawPath, scope)
  )
}

function isPureThinkCall(facts: AcpCallFacts, action: EmployeeAction): boolean {
  if (facts.kind !== 'think' || action.kind !== 'unclear') {
    return false
  }
  if ((facts.locations?.length ?? 0) > 0) {
    return false
  }
  if ((facts.content ?? []).some((entry) => entry.type === 'diff')) {
    return false
  }
  return true
}

/** Evaluates a parsed ACP employee action against look-around's shared read-only policy. */
export async function evaluateLookAroundAction(
  action: EmployeeAction,
  scope: LookAroundReadScope,
  platform: NodeJS.Platform = process.platform
): Promise<LookAroundActionDecision> {
  switch (action.kind) {
    case 'command': {
      const verdict = lookAroundShellDecision(action.command, codexCommandShells(platform))
      if (verdict.decision !== 'allow') {
        return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
      }
      if (action.cwd !== undefined) {
        if (
          !pathsAllowedSynchronously([action.cwd], scope) ||
          !(await pathsStayInside([action.cwd], 'read', scope))
        ) {
          return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
        }
      }
      return { decision: 'allow' }
    }
    case 'read': {
      if (
        !pathsAllowedSynchronously(action.paths, scope) ||
        !(await pathsStayInside(action.paths, 'read', scope))
      ) {
        return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
      }
      return { decision: 'allow' }
    }
    case 'several': {
      if (action.actions.length === 0) {
        return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
      }
      for (const part of action.actions) {
        const partDecision = await evaluateLookAroundAction(part, scope, platform)
        if (partDecision.decision !== 'allow') {
          return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
        }
      }
      return { decision: 'allow' }
    }
    default:
      // Writes, deletes, web fetch/search, MCP tools and unrecognized actions are always refused.
      return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
  }
}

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
  spec: Pick<AcpLaunchSpec, 'agent' | 'dialect'>
  readScope?: (signal: AbortSignal) => Promise<DirectReadScope | null>
  onViolation: (reason: string) => void
  platform?: NodeJS.Platform
}): AcpLookAroundGuard {
  const calls = new BoundedMap<string, AcpCallFacts>({ maxEntries: 256 })
  const askedDecisions = new BoundedMap<string, AskedRecord>({ maxEntries: 256 })
  const fallbackScope: LookAroundReadScope = { launchDirectory: input.folder, actsForOwner: true }
  let cachedScope: LookAroundReadScope | null = null
  let violated = false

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
    if (violated) {
      return
    }
    violated = true
    const reason = `Pelago stopped ${acpAgentName(input.spec.agent)} look-around: ${detail}`
    recordLookAroundReadOnlyViolation(input.sessionId, reason)
    input.onViolation(reason)
  }

  const verifyUnaskedRead = (action: Extract<EmployeeAction, { kind: 'read' }>, label: string): void => {
    const scope = cachedScope ?? fallbackScope
    if (!pathsAllowedSynchronously(action.paths, scope)) {
      triggerViolation(`unasked read outside allowed scope (${label})`)
      return
    }
    void pathsStayInside(action.paths, 'read', scope)
      .then((inside) => {
        if (!inside) {
          triggerViolation(`unasked read escaped allowed folders (${label})`)
        }
      })
      .catch(() => triggerViolation(`unasked read could not be verified (${label})`))
  }

  return {
    preloadScope: async (signal) => {
      await resolveScope(signal)
    },

    onRequest: () => {
      throw new AcpRpcError(-32601, LOOK_AROUND_REFUSAL)
    },

    onPermission: async (
      request: RequestPermissionRequest,
      context: AcpRequestContext
    ): Promise<RequestPermissionResponse> => {
      const { toolCallId } = request.toolCall
      if (violated || context.signal.aborted) {
        return denyPermission(request)
      }
      if (
        input.spec.dialect.request?.('session/request_permission', request)?.body.kind ===
        'question'
      ) {
        askedDecisions.set(toolCallId, { decision: 'deny', actionKey: 'question' })
        return denyPermission(request)
      }
      const normalized = normalizeUpdate(input.spec, request.toolCall)
      const facts = mergeAcpCall(calls.get(toolCallId), normalized)
      calls.set(toolCallId, facts)
      const action = readAcpEmployeeAction(facts)
      const scope = await resolveScope(context.signal)
      const verdict = await evaluateLookAroundAction(action, scope, input.platform)
      const actionKey = JSON.stringify(action)
      if (verdict.decision !== 'allow') {
        askedDecisions.set(toolCallId, { decision: 'deny', actionKey })
        return denyPermission(request)
      }
      // Never select `allow_always`; fail closed if the agent omits `allow_once`.
      const allowOnce = request.options.find((option) => option.kind === 'allow_once')
      if (!allowOnce) {
        askedDecisions.set(toolCallId, { decision: 'deny', actionKey })
        return denyPermission(request)
      }
      askedDecisions.set(toolCallId, { decision: 'allow', actionKey })
      return { outcome: { outcome: 'selected', optionId: allowOnce.optionId } }
    },

    observeEvent: (event: AcpSessionEvent): void => {
      if (violated) {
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
      // A pending call is waiting on permission and has not executed yet.
      if (update.status === 'pending') {
        return
      }
      const asked = askedDecisions.get(update.toolCallId)
      const action = readAcpEmployeeAction(facts)
      const label = facts.title ?? facts.name ?? facts.kind ?? update.toolCallId
      if (asked?.decision === 'allow') {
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
        if (update.status !== 'failed') {
          triggerViolation(`denied call continued executing (${label})`)
        }
        return
      }
      // Unasked tool call started executing: allow only clearly verified local reads or pure thinking.
      if (isPureThinkCall(facts, action)) {
        return
      }
      if (action.kind === 'read') {
        verifyUnaskedRead(action, label)
        return
      }
      triggerViolation(`unasked non-read tool call (${action.kind}: ${label})`)
    }
  }
}
