// Caller authentication and host-path confinement guards for `pelago.artifacts.*` RPC methods.
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import { botTurnFor } from '../../../bots/bot-turn-for'
import { resolveArtifactSourceInput } from '../../../bots/pelago-artifacts/pelago-artifact-source-reader'
import { resolveWorktreeRootPath } from '../../../bots/pelago-artifacts/pelago-artifact-source-roots'
import type { PdfVisionOcrContext } from '../../../pelago-grounding/pelago-pdf-vision-ocr'
import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { InvalidArgumentError, type RpcContext } from '../core'
import { assertNonBrowserNonPluginCaller, isPairedBrowserCaller } from './bots-caller-gates'

export function requireArtifactCaller(
  context: RpcContext,
  params: { callerSessionId?: string; botToken?: string },
  operation: string
) {
  if (isPairedBrowserCaller(context)) {
    throw new InvalidArgumentError(
      `Browser-paired clients cannot invoke ${operation}; use the desktop app or CLI.`
    )
  }
  assertNonBrowserNonPluginCaller(
    context,
    `${operation} requires an authenticated desktop, CLI, or verified local bot caller.`
  )
  const resolved = resolveCallerBotFromRpc(context, params)
  const isHumanCli = isLocalHumanCliCaller(context, params, resolved)
  const isAgentCaller = resolved.isAgent && !isHumanCli
  if (isAgentCaller && !resolved.callerBot) {
    throw new InvalidArgumentError(
      `${operation} requires the owner desktop/CLI or a verified local bot session.`
    )
  }
  return { ...resolved, isHumanCli, isAgentCaller }
}

export function assertOwnerArtifactMutationNotLocalCli(
  context: RpcContext,
  resolved: ReturnType<typeof requireArtifactCaller>,
  operation: string
): void {
  if (resolved.isHumanCli || (!resolved.isAgentCaller && context.caller?.kind === 'local-cli')) {
    throw new InvalidArgumentError(
      `${operation} must be run in Pelago on the desktop host (or from a verified employee session), not from the command line.`
    )
  }
}

export function isUnconfinedLocalOwnerCaller(
  context: RpcContext,
  isAgentCaller: boolean
): boolean {
  return (
    !isAgentCaller &&
    !context.plugin &&
    context.pairedDeviceId === undefined &&
    context.caller?.kind !== 'local-cli' &&
    context.caller?.kind !== 'paired-device' &&
    !isPairedBrowserCaller(context) &&
    (!context.callerScope || context.callerScope.kind === 'owner')
  )
}

export async function resolveArtifactCallerActsForOwner(
  context: RpcContext,
  resolved: ReturnType<typeof requireArtifactCaller>
): Promise<boolean> {
  if (!resolved.isAgentCaller) {
    return true
  }
  if (!resolved.callerBot || resolved.callerBot.paused || !resolved.verifiedSessionId) {
    return false
  }
  return (
    (await botTurnFor(context.runtime, resolved.verifiedSessionId, {
      verifiedSessionId: resolved.verifiedSessionId
    }).catch(() => 'none')) === 'owner'
  )
}

/** Verifies an agent caller is active, not in look-around/tidy-up, and acting for the owner. */
export async function assertAgentCanMutateArtifact(
  context: RpcContext,
  resolved: ReturnType<typeof requireArtifactCaller>,
  operation: string
): Promise<void> {
  if (!resolved.isAgentCaller) {
    return
  }
  if (!resolved.callerBot || !resolved.verifiedSessionId) {
    throw new InvalidArgumentError(
      `${operation} requires an authenticated active employee session.`
    )
  }
  if (resolved.callerBot.paused) {
    throw new InvalidArgumentError('Paused company employees cannot modify verified artifacts.')
  }
  if (
    context.runtime.lookAround?.botOfLook?.(resolved.verifiedSessionId) ||
    context.runtime.lookAround?.botOfTidyUp?.(resolved.verifiedSessionId)
  ) {
    throw new InvalidArgumentError(
      'Verified artifact changes are unavailable during read-only look-around or reply-only runs.'
    )
  }
  if (!(await resolveArtifactCallerActsForOwner(context, resolved))) {
    throw new InvalidArgumentError(
      `${operation} requires an active employee turn acting for the owner.`
    )
  }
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

export async function resolveArtifactSourceForCaller(args: {
  context: RpcContext
  params: {
    filePath?: string
    text?: string
    sourceLabel?: string
    worktreeId?: string
  }
  resolved: ReturnType<typeof requireArtifactCaller>
  visionOcr?: PdfVisionOcrContext
}) {
  const { context, params, resolved } = args
  const unconfinedLocalOwner = isUnconfinedLocalOwnerCaller(context, resolved.isAgentCaller)
  const confinedCaller = !unconfinedLocalOwner
  assertAuthorizedArtifactFilePath({
    filePath: params.filePath,
    worktreeId: params.worktreeId,
    unconfinedLocalOwner,
    hasCallerBot: Boolean(resolved.callerBot)
  })
  const actsForOwner = !confinedCaller
    ? true
    : resolved.callerBot && resolved.verifiedSessionId
      ? (await botTurnFor(context.runtime, resolved.verifiedSessionId, {
          verifiedSessionId: resolved.verifiedSessionId
        }).catch(() => 'none')) === 'owner'
      : false
  if (resolved.isAgentCaller && (!actsForOwner || resolved.callerBot?.paused === true)) {
    throw new InvalidArgumentError(
      'Verified artifact extraction and verification require an active employee turn acting for the owner.'
    )
  }
  // For inline-text agent calls that pass `worktreeId`, validate workspace authorization before stamping it.
  if (confinedCaller && !params.filePath && params.worktreeId) {
    const validatedRoot = await resolveWorktreeRootPath(
      context.runtime,
      params.worktreeId,
      true,
      resolved.callerBot?.id ?? null,
      resolved.verifiedSessionId ?? null
    )
    if (!validatedRoot) {
      throw new InvalidArgumentError(`Workspace "${params.worktreeId}" could not be resolved.`)
    }
  }
  return resolveArtifactSourceInput({
    runtime: context.runtime,
    filePath: params.filePath,
    text: params.text,
    sourceLabel: params.sourceLabel,
    worktreeId: params.worktreeId,
    // Enforce allowedRoots containment for agents, paired mobile devices, and plugins.
    isAgentCaller: confinedCaller,
    actsForOwner,
    callerBotId: resolved.callerBot?.id ?? null,
    callerSessionId: resolved.verifiedSessionId ?? null,
    callerBotFolder: resolved.callerBot?.folder ?? null,
    ...(args.visionOcr ? { visionOcr: args.visionOcr } : {})
  })
}

export function normalizeFactTextForProvenance(raw: string): string {
  const cleaned = raw.trim().replace(/^[*-]\s+/, '')
  const parsed = parseBotMemoryFacts(`- ${cleaned}`)[0]?.text
  return parsed?.trim() || cleaned
}
