// Session-level extra read-only places, calibration, and launch-token helpers for Pelago Direct.
import {
  parseExecutionHostId,
  UNRESOLVED_OWNER_HOST_ID
} from '../../shared/execution-host/execution-host'
import { readInjectedBotToken } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type {
  AgentSessionExecutionLocation,
  AgentSessionRecord
} from '../../shared/agent-session/lifecycle/agent-session-record'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import type { ExternalWriteScope } from '../bots/owner-named-places/owner-named-write-policy'
import { mergeUniqueAllowedDirs } from '../bots/pelago-shared-deliverables'
import type { StructuredAgentSessionLifecycleEvent } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import type { StructuredAgentLaunchSources } from '../runtime/agent-session/launch/structured-agent-launch-composition'
import {
  getSessionCalibrationState,
  invalidateMeasuredAnchorAfterL1Clearing,
  setSessionCalibrationState
} from './pelago-direct-context-usage'
import { resolveTurnReadonlyAttachedFiles } from './pelago-direct-local-commands'
import { sanitizeMcpSingleLineLabel } from './pelago-direct-mcp-schema'

export function buildDirectEndedLifecycleEvent(args: {
  sessionId: string
  fence: number
  generation: string
  requested: boolean
  reason: string
}): StructuredAgentSessionLifecycleEvent {
  return {
    type: 'ended',
    sessionId: args.sessionId,
    reason: args.reason,
    cause: args.requested ? 'requested-close' : 'unexpected-exit',
    processExit: { root: 'exited', workload: 'exited' },
    fence: args.fence,
    acquisitionGeneration: args.generation,
    observedAt: Date.now()
  }
}

export function supportsPelagoDirectLocation(location: AgentSessionExecutionLocation): boolean {
  const parsed = parseExecutionHostId(location.executionHostId)
  return parsed !== null && parsed.id !== UNRESOLVED_OWNER_HOST_ID
}

export async function mergeSessionExtraReadPlaces(args: {
  sessionId: string
  readOnlyMode: ReadOnlySessionMode | null
  readonlyAllowedDirs: string[]
  resolveSessionExtraReadPlaces?: (
    sessionId: string
  ) => Promise<{ dirs: string[]; files: string[]; writeScope?: ExternalWriteScope }>
}): Promise<{
  readonlyAllowedDirs: string[]
  readonlyAllowedFiles: string[]
  externalWriteScope?: ExternalWriteScope
}> {
  if (args.readOnlyMode !== null || !args.resolveSessionExtraReadPlaces) {
    return { readonlyAllowedDirs: args.readonlyAllowedDirs, readonlyAllowedFiles: [] }
  }
  const extra = await args
    .resolveSessionExtraReadPlaces(args.sessionId)
    .catch(() => ({ dirs: [], files: [] as string[], writeScope: undefined }))
  return {
    readonlyAllowedDirs: mergeUniqueAllowedDirs(args.readonlyAllowedDirs, extra.dirs),
    readonlyAllowedFiles: extra.files,
    ...(extra.writeScope ? { externalWriteScope: extra.writeScope } : {})
  }
}

export function emitTurnStartupNotices(args: {
  personaUnavailable: boolean
  warnings: readonly string[]
  failedServers: readonly string[]
  emitNotice: (text: string) => void
}): void {
  if (args.personaUnavailable) {
    args.emitNotice(
      'The bound company employee is currently paused or unavailable; running in manual approval mode without employee persona.'
    )
  }
  if (args.warnings.length > 0) {
    args.emitNotice(args.warnings.join(' '))
  }
  if (args.failedServers.length > 0) {
    args.emitNotice(
      `Host MCP server(s) unavailable for this turn: ${args.failedServers.map((n) => sanitizeMcpSingleLineLabel(n, 64)).join(', ')}`
    )
  }
}

export async function resolveMergedTurnReadonlyFiles(
  input: Parameters<typeof resolveTurnReadonlyAttachedFiles>[0] & {
    liveExtraFiles: readonly string[]
  }
): Promise<string[]> {
  const attached = await resolveTurnReadonlyAttachedFiles(input)
  return [...new Set([...attached, ...input.liveExtraFiles])]
}

export function syncTurnCalibrationAfterL1Clearing(args: {
  sessionId: string
  historyLength: number
  contextWindowTokens: number
  overheadTokens: number
  liveTurnTokenBudget: number
}): void {
  const priorCal = getSessionCalibrationState(args.sessionId)
  if (priorCal.lastMeasuredTotalInputTokens <= 0) {
    return
  }
  const inv = invalidateMeasuredAnchorAfterL1Clearing(priorCal, args.historyLength)
  const win = Math.max(1, args.contextWindowTokens)
  const pct = Math.max(
    50,
    Math.min(80, Math.round(((args.overheadTokens + args.liveTurnTokenBudget) / win) * 100))
  )
  const nextCal =
    priorCal.thrashPhase !== 'verify'
      ? inv
      : (priorCal.lastMeasuredTotalInputTokens / win) * 100 >= pct
        ? {
            ...inv,
            thrashPhase: 'suspended' as const,
            thrashSuspendedAtTokens: priorCal.lastMeasuredTotalInputTokens
          }
        : { ...inv, thrashPhase: 'idle' as const, thrashSuspendedAtTokens: 0 }
  setSessionCalibrationState(args.sessionId, nextCal)
}

export async function resolveLaunchBotToolsToken(args: {
  record: AgentSessionRecord
  launchDirectory: string
  spawnToken: string
  sources: StructuredAgentLaunchSources
}): Promise<string | undefined> {
  if (!args.sources.resolveToolServers) {
    return undefined
  }
  try {
    const tools = await args.sources.resolveToolServers(
      args.record,
      args.launchDirectory,
      false,
      args.spawnToken
    )
    return (
      (tools?.env ? readInjectedBotToken(tools.env) : undefined) ??
      (tools?.commandEnv ? readInjectedBotToken(tools.commandEnv) : undefined)
    )
  } catch (error) {
    console.warn(
      '[pelago-direct] bot tools token could not be resolved; continuing without bot CLI token',
      error
    )
    return undefined
  }
}
