// Least-privilege cross-bot read authorization for Pelago Verified Artifacts (pipeline, delegation chain, War Room).
import type { Bot } from '../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { isOrgAncestor } from '../../../shared/ztc-bots/pelago-org-tree'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botGroupRoomOfSession, runtimeBotGroups } from '../bot-group-runtime'

export type ArtifactAccessSubject = {
  artifactId: string
  producerBotId: string | null
  sessionId?: string | null
  contextId: string | null
  worktreeId: string | null
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function containsBoundedArtifactId(text: string | null | undefined, artifactId: string): boolean {
  if (!text || !text.includes(artifactId)) {
    return false
  }
  const re = new RegExp(`(?<![A-Za-z0-9._:-])${escapeRegExp(artifactId)}(?![A-Za-z0-9._:-])`)
  return re.test(text)
}

function delegationExplicitlyCitesArtifact(
  resultJson: string | null | undefined,
  artifactId: string
): boolean {
  if (!resultJson) {
    return false
  }
  try {
    const parsed: unknown = JSON.parse(resultJson)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return false
    }
    const ids = (parsed as Record<string, unknown>).artifactIds
    return Array.isArray(ids) && ids.some((entry) => entry === artifactId)
  } catch {
    return false
  }
}

function groupRoomAuthoritativelySharedArtifact(
  runtime: OrcaRuntimeService,
  groupId: string,
  threadId: string | undefined,
  artifact: ArtifactAccessSubject
): boolean {
  try {
    const messages = runtimeBotGroups(runtime).store.roomMessages(groupId, threadId, 100)
    return messages.some((msg) => {
      // 1. Direct human owner post (not an external/automation trigger).
      if (
        msg.author.kind === 'owner' &&
        !msg.memorySource &&
        !msg.triggeredBy &&
        containsBoundedArtifactId(msg.text, artifact.artifactId)
      ) {
        return true
      }
      // 2. The artifact's own producer bot explicitly cited its own artifact in the room.
      if (!artifact.producerBotId) {
        return false
      }
      if (
        msg.author.kind === 'bot' &&
        msg.author.id === artifact.producerBotId &&
        containsBoundedArtifactId(msg.text, artifact.artifactId)
      ) {
        return true
      }
      return msg.turns.some(
        (turn) =>
          turn.revoked !== true &&
          turn.botId === artifact.producerBotId &&
          (containsBoundedArtifactId(turn.reply, artifact.artifactId) ||
            containsBoundedArtifactId(turn.answer, artifact.artifactId))
      )
    })
  } catch {
    return false
  }
}

/**
 * Authorizes an agent caller to read a verified artifact:
 * 1. Own artifact (`producerBotId === callerBot.id`),
 * 2. Active SOP pipeline step in the same run (`contextId`),
 * 3. Delegation chain: bot-produced artifact attached to or produced in an isolated delegation
 *    session issued by `callerBot` or assigned to an org descendant of `callerBot` (`isOrgAncestor`),
 * 4. Active War Room channel: artifact rooted in the channel workspace, produced by a current
 *    channel member session, or explicitly shared by the owner or the artifact's producer.
 */
export async function canBotReadArtifact(args: {
  runtime: OrcaRuntimeService
  callerBot: Bot
  verifiedSessionId?: string | null
  actsForOwner?: boolean
  artifact: ArtifactAccessSubject
  allowWarRoom?: boolean
}): Promise<boolean> {
  const {
    runtime,
    callerBot,
    verifiedSessionId,
    actsForOwner = false,
    artifact,
    allowWarRoom = true
  } = args
  // Fail closed for paused bots across ALL artifact read scopes.
  if (callerBot.paused) {
    return false
  }
  // External/untrusted triggers may only inspect artifacts created inside that exact same untrusted session.
  if (!actsForOwner) {
    return (
      artifact.producerBotId === callerBot.id &&
      Boolean(verifiedSessionId) &&
      artifact.sessionId === verifiedSessionId
    )
  }
  if (artifact.producerBotId === callerBot.id) {
    return true
  }

  // 1. Same active SOP pipeline run.
  if (artifact.contextId && verifiedSessionId && runtime.pelagoPipelines?.isSessionActiveInPipelineRun) {
    const allowedPipeline = await runtime.pelagoPipelines
      .isSessionActiveInPipelineRun(verifiedSessionId, artifact.contextId)
      .catch(() => false)
    if (allowedPipeline) {
      return true
    }
  }

  // 2. Delegation supervision chain (direct issuer OR org ancestor of assignee).
  // Never disclose human-owned (`producerBotId === null`) or unrelated third-party artifacts via bot delegations.
  if (artifact.producerBotId && runtime.pelagoOrg?.findDelegationsForArtifact) {
    const delegations = await runtime.pelagoOrg
      .findDelegationsForArtifact(artifact.artifactId, artifact.sessionId ?? null)
      .catch(() => [])
    if (delegations.length > 0) {
      const bots = runtime.bots?.list?.() ?? []
      const botById = new Map(bots.map((b) => [b.id, b]))
      const departments = runtime.pelagoOrg.listDepartments
        ? await runtime.pelagoOrg.listDepartments().catch(() => [])
        : []
      const authorizedByDelegation = delegations.some((del) => {
        const callerCanSupervise =
          del.issuerBotId === callerBot.id ||
          isOrgAncestor(bots, callerBot.id, del.assigneeBotId, departments)
        if (!callerCanSupervise) {
          return false
        }
        const explicitlyAttached = delegationExplicitlyCitesArtifact(
          del.resultJson,
          artifact.artifactId
        )
        const assigneeBot = botById.get(del.assigneeBotId)
        const matchedViaSession =
          Boolean(artifact.sessionId) &&
          del.assigneeSessionId === artifact.sessionId &&
          // Never treat a bot's permanent Home Chat as a delegation-wide artifact grant after rework fallback.
          (!assigneeBot?.chatSessionId || del.assigneeSessionId !== assigneeBot.chatSessionId)
        if (!explicitlyAttached && !matchedViaSession) {
          return false
        }
        // Verify artifact provenance belongs to the assignee or its subordinate chain.
        return (
          artifact.producerBotId === del.assigneeBotId ||
          matchedViaSession ||
          isOrgAncestor(bots, del.assigneeBotId, artifact.producerBotId!, departments)
        )
      })
      if (authorizedByDelegation) {
        return true
      }
    }
  }

  // 3. Active War Room channel sharing.
  if (allowWarRoom && verifiedSessionId) {
    const roomInfo = botGroupRoomOfSession(runtime, verifiedSessionId)
    if (roomInfo) {
      const { group, threadId } = roomInfo
      const callerIsMember = group.members.some((m) => m.botId === callerBot.id)
      if (callerIsMember) {
        const folderId = group.folderWorkspaceId
        const folderKey = folderId ? folderWorkspaceKey(folderId) : null
        if (
          folderId &&
          (artifact.worktreeId === folderId || artifact.worktreeId === folderKey)
        ) {
          return true
        }
        if (
          artifact.sessionId &&
          group.members.some((m) => m.sessionId === artifact.sessionId)
        ) {
          return true
        }
        if (
          (!artifact.producerBotId ||
            group.members.some((m) => m.botId === artifact.producerBotId)) &&
          groupRoomAuthoritativelySharedArtifact(runtime, group.id, threadId, artifact)
        ) {
          return true
        }
      }
    }
  }

  return false
}

/** Filters an artifact summary list down to entries `callerBot` is authorized to read. */
export async function filterAuthorizedArtifactsForBot<
  T extends {
    artifactId: string
    producerBotId: string | null
    contextId: string | null
    worktreeId: string | null
  }
>(args: {
  runtime: OrcaRuntimeService
  callerBot: Bot
  verifiedSessionId?: string | null
  actsForOwner?: boolean
  artifacts: readonly T[]
}): Promise<T[]> {
  const results = await Promise.all(
    args.artifacts.map(async (artifact) => ({
      artifact,
      allowed: await canBotReadArtifact({
        runtime: args.runtime,
        callerBot: args.callerBot,
        verifiedSessionId: args.verifiedSessionId,
        actsForOwner: args.actsForOwner,
        artifact
      })
    }))
  )
  return results.filter((entry) => entry.allowed).map((entry) => entry.artifact)
}
