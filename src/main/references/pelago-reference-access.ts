// Cross-bot & workspace isolation helpers for all 12 Pelago reference providers (100% Electron-free).
import { isAbsolute, relative, resolve } from 'node:path'
import type { PelagoReferenceKind } from '../../shared/references/pelago-reference-kinds'
import type { PelagoReferenceUri } from '../../shared/references/pelago-reference-uri'
import type {
  PelagoReferenceAccessContext,
  PelagoReferenceProviderResult
} from './pelago-reference-registry'
import type {
  PelagoRefApprovalRecord,
  PelagoRefArtifactRecord,
  PelagoRefBotRecord,
  PelagoRefChatRecord,
  PelagoRefCronRecord,
  PelagoRefMemoryRecord,
  PelagoRefPrRecord,
  PelagoRefSopRecord,
  PelagoRefTaskRecord,
  PelagoRefWorkspaceRecord
} from './pelago-reference-providers-types'
import type { PelagoScratchReference } from '../../shared/references/pelago-reference-contracts'

/** Returns true when caller is a non-owner bot or restricted session requiring strict isolation. */
export function isNonOwnerReferenceCaller(ctx: PelagoReferenceAccessContext): boolean {
  if (ctx.actsForOwner === true) {
    return false
  }
  return ctx.actsForOwner === false || Boolean(ctx.callerBotId)
}

export function deniedReferenceResult(
  id: string,
  kind: PelagoReferenceKind,
  reason?: string
): PelagoReferenceProviderResult {
  return {
    exists: false,
    denied: true,
    title: id,
    subtitle: 'permission denied',
    summary:
      reason ??
      `Access denied: current caller is not authorized to access this ${kind} reference.`
  }
}

function isPathWithinAnyRoot(candidatePath: string, roots: readonly string[]): boolean {
  const normCandidate = resolve(candidatePath)
  for (const root of roots) {
    if (!root) {
      continue
    }
    const normRoot = resolve(root)
    const rel = relative(normRoot, normCandidate)
    if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
      return true
    }
  }
  return false
}

export function canAccessBotRef(bot: PelagoRefBotRecord, ctx: PelagoReferenceAccessContext): boolean {
  if (!isNonOwnerReferenceCaller(ctx)) {
    return true
  }
  return Boolean(ctx.callerBotId && bot.id === ctx.callerBotId)
}

export function canAccessChatRef(
  chat: PelagoRefChatRecord,
  ctx: PelagoReferenceAccessContext
): boolean {
  if (!isNonOwnerReferenceCaller(ctx)) {
    return true
  }
  if (ctx.callerBotId && chat.botId && chat.botId === ctx.callerBotId) {
    return true
  }
  return Boolean(ctx.sessionId && chat.id === ctx.sessionId)
}

export function canAccessSopRef(
  _sop: PelagoRefSopRecord,
  ctx: PelagoReferenceAccessContext
): boolean {
  return !isNonOwnerReferenceCaller(ctx)
}

export function canAccessApprovalRef(
  approval: PelagoRefApprovalRecord,
  ctx: PelagoReferenceAccessContext
): boolean {
  if (!isNonOwnerReferenceCaller(ctx)) {
    return true
  }
  return Boolean(ctx.callerBotId && approval.actorBotId && approval.actorBotId === ctx.callerBotId)
}

export function canAccessTaskRef(
  task: PelagoRefTaskRecord,
  ctx: PelagoReferenceAccessContext
): boolean {
  if (!isNonOwnerReferenceCaller(ctx)) {
    return true
  }
  if (!ctx.callerBotId) {
    return false
  }
  return task.assigneeBotId === ctx.callerBotId || task.requesterBotId === ctx.callerBotId
}

export function canAccessMemoryRef(
  memory: PelagoRefMemoryRecord,
  ctx: PelagoReferenceAccessContext
): boolean {
  if (!isNonOwnerReferenceCaller(ctx)) {
    return true
  }
  if (!ctx.callerBotId) {
    return false
  }
  if (memory.botId && memory.botId === ctx.callerBotId) {
    return true
  }
  return memory.memoryScopeType === 'shared' || memory.scope === 'company:shared'
}

export function canAccessArtifactRef(
  artifact: PelagoRefArtifactRecord,
  ctx: PelagoReferenceAccessContext
): boolean {
  if (!isNonOwnerReferenceCaller(ctx)) {
    return true
  }
  if (ctx.callerBotId && artifact.producerBotId && artifact.producerBotId === ctx.callerBotId) {
    return true
  }
  return Boolean(ctx.sessionId && artifact.sessionId && artifact.sessionId === ctx.sessionId)
}

export function canAccessWorktreeRef(
  worktree: PelagoRefWorkspaceRecord,
  ctx: PelagoReferenceAccessContext
): boolean {
  if (!isNonOwnerReferenceCaller(ctx)) {
    return true
  }
  if (ctx.allowedWorkspaceRoots && ctx.allowedWorkspaceRoots.length > 0) {
    return isPathWithinAnyRoot(worktree.path, ctx.allowedWorkspaceRoots)
  }
  if (ctx.launchDirectory && isPathWithinAnyRoot(worktree.path, [ctx.launchDirectory])) {
    return true
  }
  return Boolean(ctx.workspaceId && worktree.id === ctx.workspaceId)
}

export function canAccessPrRef(pr: PelagoRefPrRecord, ctx: PelagoReferenceAccessContext): boolean {
  if (!isNonOwnerReferenceCaller(ctx)) {
    return true
  }
  if (ctx.callerBotId && pr.botId && pr.botId === ctx.callerBotId) {
    return true
  }
  return Boolean(ctx.workspaceId && pr.worktreeId && pr.worktreeId === ctx.workspaceId)
}

export function canAccessCronRef(
  cron: PelagoRefCronRecord,
  ctx: PelagoReferenceAccessContext
): boolean {
  if (!isNonOwnerReferenceCaller(ctx)) {
    return true
  }
  return Boolean(ctx.callerBotId && cron.botId && cron.botId === ctx.callerBotId)
}

export function canAccessScratchRef(
  scratch: PelagoScratchReference,
  ctx: PelagoReferenceAccessContext
): boolean {
  if (!isNonOwnerReferenceCaller(ctx)) {
    return true
  }
  if (!ctx.sessionId) {
    return false
  }
  return scratch.sessionId === ctx.sessionId || scratch.citedInSessionId === ctx.sessionId
}

/**
 * Default host-level `checkAccess` guard wired into `PelagoReferencesHost`: blocks owner-only
 * kinds (`sop`, `cron` without bot ownership) and unidentified non-owner callers fail-closed.
 */
export function evaluateDefaultReferenceAccess(
  ref: PelagoReferenceUri,
  ctx: PelagoReferenceAccessContext
): { allowed: boolean; reason?: string } {
  if (!isNonOwnerReferenceCaller(ctx)) {
    return { allowed: true }
  }
  if (ref.kind === 'sop') {
    return {
      allowed: false,
      reason: 'Access denied: non-owner sessions cannot resolve organization SOP definitions.'
    }
  }
  if (!ctx.callerBotId && !ctx.sessionId && ref.kind !== 'file' && ref.kind !== 'worktree') {
    return {
      allowed: false,
      reason: `Access denied: anonymous non-owner caller cannot resolve ${ref.kind} references.`
    }
  }
  return { allowed: true }
}
