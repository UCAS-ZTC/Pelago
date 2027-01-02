// Runtime caller identity + owner-provenance resolver for Pelago governance RPC methods.
import type { Bot } from '../../../shared/bot-types'
import { isPelagoExecutionGovernanceAction } from '../../../shared/ztc-bots/pelago-governance-contract'
import { InvalidArgumentError, type RpcContext } from '../../runtime/rpc/core'
import { isAgentRpcCaller } from '../../runtime/rpc/callers/rpc-caller-identity'
import { getContextBotCliAuth } from '../../runtime/rpc/server/bot-cli-auth-tokens'
import { isRestrictedNonWorkspaceSession } from '../../runtime/rpc/server/workspace-cli-session-guard'
import { BOT_TOKEN_ENDED, botOfToken } from '../bot-of-caller'
import { botTurnFor } from '../bot-turn-for'
import { resolveBotForZtcEventSession } from '../ztc-events/ztc-event-producers'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import {
  evaluatePelagoGovernanceAccess,
  type PelagoGovernanceDecision,
  type PelagoGovernanceRequest
} from './pelago-governance-gate'
import {
  isLookAroundOrTidyUpSession,
  resolveGovernanceTurnContext
} from './pelago-governance-turn-context'

function isPrivilegedGovernanceMutationForBrowser(request: PelagoGovernanceRequest): boolean {
  if (request.touchesPrivilegePolicy || isPelagoExecutionGovernanceAction(request.action)) {
    return true
  }
  switch (request.action) {
    case 'shared_soul.set':
    case 'shared_defaults.set':
    case 'shared_memory.edit':
    case 'shared_memory.undo':
    case 'shared_skill.edit':
    case 'department.memory.set':
    case 'group_meta.set':
    case 'event_rule.upsert':
    case 'event_rule.toggle':
    case 'event_rule.delete':
    case 'pipeline.upsert':
    case 'pipeline.toggle':
    case 'pipeline.delete':
    case 'pipeline.gate_approval':
    case 'company_tool.save':
    case 'automation.limits.update':
    case 'automation.emergency_stop':
    case 'automation.emergency_resume':
    case 'approval.matter_request':
    case 'bot.org.assign':
    case 'bot.configure':
    case 'bot.private_memory.write':
    case 'bot.private_skill.write':
    case 'bot.create':
    case 'department.upsert':
    case 'department.delete':
    case 'department.assign':
      return true
    default:
      return false
  }
}

export type PelagoResolvedCaller = {
  isAgent: boolean
  isBotCli?: boolean
  callerBot: Bot | null
  verifiedSessionId: string | undefined
}

export function resolveCallerBotFromRpc(
  context: RpcContext,
  callerFields: { callerSessionId?: string; botToken?: string }
): PelagoResolvedCaller {
  const { runtime } = context
  const botCliAuth = getContextBotCliAuth(context)
  const isBotCliScope = context.callerScope?.kind === 'bot-cli'
  const isAgent = Boolean(
    botCliAuth || isBotCliScope || (context.caller && isAgentRpcCaller(context.caller))
  )
  if (!isAgent) {
    return { isAgent: false, callerBot: null, verifiedSessionId: undefined }
  }
  const sessionId = callerFields.callerSessionId?.trim() || undefined

  // Transport-bound bot-cli token: even if the child clears ORCA_AGENT_SESSION_ID/ORCA_BOT_TOOLS_TOKEN,
  // identity stays permanently pinned to the sealed session and can NEVER escalate to human local-cli.
  if (botCliAuth?.kind === 'session') {
    if (sessionId && sessionId !== botCliAuth.sessionId) {
      throw new InvalidArgumentError('callerSessionId does not match the authenticated bot session.')
    }
    const transportBot = resolveBotForZtcEventSession(
      runtime,
      botCliAuth.sessionId,
      context.pairedDeviceId
    )
    if (callerFields.botToken) {
      const tokenCaller = botOfToken(runtime, callerFields.botToken, context.pairedDeviceId)
      if (tokenCaller.kind === 'ended') {
        throw new InvalidArgumentError(BOT_TOKEN_ENDED)
      }
      if (tokenCaller.kind === 'bot' && (!transportBot || transportBot.id !== tokenCaller.bot.id)) {
        throw new InvalidArgumentError('botToken does not match the authenticated bot session.')
      }
    }
    return {
      isAgent: true,
      isBotCli: true,
      callerBot: transportBot,
      verifiedSessionId: transportBot ? botCliAuth.sessionId : undefined
    }
  }

  // Non-session transport tokens (`workspace` / `shared-tool-process`) can NEVER claim an employee botToken
  // or impersonate an employee, group member, pipeline step, or structured coding worker session.
  if (botCliAuth !== null) {
    if (callerFields.botToken) {
      throw new InvalidArgumentError(
        'Workspace or shared tool CLI sessions cannot use a company employee botToken.'
      )
    }
    if (sessionId && isRestrictedNonWorkspaceSession(runtime as never, sessionId)) {
      throw new InvalidArgumentError(
        'Workspace or shared tool CLI sessions cannot impersonate an employee, group member, or structured worker session.'
      )
    }
    return {
      isAgent: true,
      isBotCli: true,
      callerBot: null,
      verifiedSessionId: undefined
    }
  }

  const isBotCli = Boolean(botCliAuth || isBotCliScope)
  const sessionBot = sessionId
    ? resolveBotForZtcEventSession(runtime, sessionId, context.pairedDeviceId)
    : null

  if (callerFields.botToken) {
    const tokenCaller = botOfToken(runtime, callerFields.botToken, context.pairedDeviceId)
    if (tokenCaller.kind === 'ended') {
      throw new InvalidArgumentError(BOT_TOKEN_ENDED)
    }
    if (tokenCaller.kind === 'bot') {
      // Prevent combining one bot's token with another bot's session ID to spoof provenance or grants.
      if (sessionId && (!sessionBot || sessionBot.id !== tokenCaller.bot.id)) {
        throw new InvalidArgumentError(
          'callerSessionId does not belong to the bot owning botToken.'
        )
      }
      return {
        isAgent: true,
        ...(isBotCli ? { isBotCli: true } : {}),
        callerBot: tokenCaller.bot,
        verifiedSessionId: sessionBot ? sessionId : undefined
      }
    }
  }
  // Fail closed: never authenticate a bot purely from caller-supplied `callerSessionId` without a verified `botToken`.
  return {
    isAgent: true,
    ...(isBotCli ? { isBotCli: true } : {}),
    callerBot: null,
    verifiedSessionId: undefined
  }
}

/** True when an agent RPC caller came from the local human terminal CLI (never a bot-cli transport token). */
export function isLocalHumanCliCaller(
  context: RpcContext,
  callerFields: { callerSessionId?: string; botToken?: string },
  resolved: PelagoResolvedCaller
): boolean {
  if (
    resolved.isBotCli ||
    getContextBotCliAuth(context) !== null ||
    Boolean(context.plugin) ||
    (context.callerScope !== undefined && context.callerScope.kind !== 'owner')
  ) {
    return false
  }
  return (
    resolved.isAgent &&
    !resolved.callerBot &&
    !callerFields.callerSessionId &&
    !callerFields.botToken &&
    context.pairedDeviceId === undefined &&
    context.caller?.kind === 'local-cli'
  )
}

/** Resolves caller identity + provenance at RPC runtime and returns a governance decision (or throws). */
export async function authorizePelagoGovernance(
  context: RpcContext,
  callerFields: { callerSessionId?: string; botToken?: string },
  request: PelagoGovernanceRequest
): Promise<Exclude<PelagoGovernanceDecision, { verdict: 'deny' }>> {
  const { runtime } = context
  if (!context.caller || Boolean(context.plugin) || context.callerScope?.kind === 'plugin') {
    throw new InvalidArgumentError('Governance-protected actions require a verified desktop or bot caller.')
  }
  if (
    context.callerScope?.kind === 'runtime-paired' &&
    context.callerScope.browser === true &&
    isPrivilegedGovernanceMutationForBrowser(request)
  ) {
    throw new InvalidArgumentError(
      'Browser-paired clients are not permitted to perform privileged governance mutations.'
    )
  }
  const resolved = resolveCallerBotFromRpc(context, callerFields)

  if (isLocalHumanCliCaller(context, callerFields, resolved)) {
    throw new InvalidArgumentError(
      'Company governance changes must be made in Pelago on the desktop host (or from an authenticated employee session), not from the command line.'
    )
  }

  if (!resolved.isAgent) {
    return {
      verdict: 'allow',
      actorKind: 'owner',
      actorBot: null,
      authorizedByBotId: null,
      delegationId: null
    }
  }

  const { callerBot, verifiedSessionId } = resolved
  if (isLookAroundOrTidyUpSession(runtime, verifiedSessionId)) {
    throw new InvalidArgumentError(
      'Look-around sessions are read-only and cannot modify governance configuration.'
    )
  }
  const defaults = await readZtcSharedDefaults()
  // Fail closed on Gate 1: bots must present a verified session whose running turn acts for the owner.
  const turnFor =
    callerBot && verifiedSessionId
      ? await botTurnFor(runtime, verifiedSessionId, { verifiedSessionId })
      : 'none'
  const rawDelegation =
    callerBot && verifiedSessionId
      ? await runtime.pelagoOrg.findActiveDelegationForSession(verifiedSessionId)
      : null
  const activeDelegation =
    rawDelegation && callerBot && rawDelegation.assigneeBotId === callerBot.id
      ? rawDelegation
      : null

  const departments = await runtime.pelagoOrg.listDepartments()
  const turnContext =
    turnFor === 'owner' && verifiedSessionId !== undefined
      ? resolveGovernanceTurnContext(runtime, verifiedSessionId, activeDelegation, {
          forSelfWorkflowCreate: request.action === 'pipeline.upsert'
        })
      : { ownerIsAsking: false, turnReadExternalContent: false }
  const decision = evaluatePelagoGovernanceAccess({
    isOwnerCaller: false,
    callerBot,
    turnActsForOwner: turnFor === 'owner',
    ownerIsAsking: turnContext.ownerIsAsking,
    turnReadExternalContent: turnContext.turnReadExternalContent,
    bots: runtime.bots.list(),
    departments,
    policy: defaults.governancePolicy,
    activeDelegation,
    request
  })
  if (decision.verdict === 'deny') {
    throw new InvalidArgumentError(decision.message)
  }
  return decision
}
