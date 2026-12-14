// Caller authentication and host-path confinement guards for `pelago.artifacts.*` RPC methods.
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import { resolveArtifactSourceInput } from '../../../bots/pelago-artifacts/pelago-artifact-source-reader'
import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { InvalidArgumentError, type RpcContext } from '../core'

export function requireArtifactCaller(
  context: RpcContext,
  params: { callerSessionId?: string; botToken?: string },
  operation: string
) {
  const resolved = resolveCallerBotFromRpc(context, params)
  const isHumanCli = isLocalHumanCliCaller(context, params, resolved)
  const isAgentCaller = resolved.isAgent && !isHumanCli
  if (isAgentCaller && !resolved.callerBot) {
    throw new InvalidArgumentError(
      `${operation} requires the owner desktop/CLI or a verified local bot session.`
    )
  }
  return { ...resolved, isAgentCaller }
}

export function isUnconfinedLocalOwnerCaller(
  context: RpcContext,
  isAgentCaller: boolean
): boolean {
  return !isAgentCaller && !context.plugin && context.pairedDeviceId === undefined
}

export function assertAuthorizedArtifactFilePath(args: {
  filePath?: string
  worktreeId?: string
  unconfinedLocalOwner: boolean
  hasCallerBot: boolean
}): void {
  if (!args.filePath || args.unconfinedLocalOwner) {
    return
  }
  if (!args.worktreeId && !args.hasCallerBot) {
    throw new InvalidArgumentError(
      'Reading a filePath without worktreeId is restricted to the local desktop or CLI owner.'
    )
  }
}

export function resolveArtifactSourceForCaller(args: {
  context: RpcContext
  params: {
    filePath?: string
    text?: string
    sourceLabel?: string
    worktreeId?: string
  }
  resolved: ReturnType<typeof requireArtifactCaller>
}) {
  const { context, params, resolved } = args
  const unconfinedLocalOwner = isUnconfinedLocalOwnerCaller(context, resolved.isAgentCaller)
  assertAuthorizedArtifactFilePath({
    filePath: params.filePath,
    worktreeId: params.worktreeId,
    unconfinedLocalOwner,
    hasCallerBot: Boolean(resolved.callerBot)
  })
  return resolveArtifactSourceInput({
    runtime: context.runtime,
    filePath: params.filePath,
    text: params.text,
    sourceLabel: params.sourceLabel,
    worktreeId: params.worktreeId,
    // Enforce allowedRoots containment for agents, paired mobile devices, and plugins.
    isAgentCaller: !unconfinedLocalOwner,
    callerBotId: resolved.callerBot?.id ?? null,
    callerBotFolder: resolved.callerBot?.folder ?? null
  })
}

export function normalizeFactTextForProvenance(raw: string): string {
  const cleaned = raw.trim().replace(/^[*-]\s+/, '')
  const parsed = parseBotMemoryFacts(`- ${cleaned}`)[0]?.text
  return parsed?.trim() || cleaned
}
