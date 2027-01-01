// Scoped governance policy evaluator for Pelago SOP pipeline mutations.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { EffectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import { listSubtreeBotIds } from '../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoGovernanceDecision, PelagoGovernanceRequest } from './pelago-governance-gate'

export function evaluatePipelineGovernanceAccess(params: {
  bot: Bot
  auth: EffectiveBotAuthority
  bots: readonly Bot[]
  departments?: readonly PelagoDepartmentRecord[]
  request: PelagoGovernanceRequest
  /** The owner asked for it in this chat (see ownerIsAskingInChat). */
  ownerIsAsking?: boolean
  authMeta: {
    actorKind: 'bot'
    actorBot: Bot
    authorizedByBotId: string | null
    delegationId: string | null
  }
  direct: () => PelagoGovernanceDecision
  deny: (message: string) => PelagoGovernanceDecision
}): PelagoGovernanceDecision {
  const { bot, auth, bots, departments, request, authMeta, direct, deny } = params
  const hasShell = Boolean(request.pipelineContainsShell)
  const hasWriteFile = Boolean(request.pipelineContainsWriteFile)
  const hasSchedule = Boolean(request.pipelineContainsSchedule)
  const hasSubpipeline = Boolean(request.pipelineContainsSubpipeline)
  const hasRemote = Boolean(request.pipelineContainsRemoteAgent)
  const hasUnresolvedSub = Boolean(request.pipelineHasUnresolvedSubpipeline)
  const hasIm = Boolean(request.pipelineContainsImSink)
  const hasShared = Boolean(request.pipelineContainsSharedSink)
  // Employees passing work on, checks between them and a card on Home, by the clock or not: what the owner asked
  // for in this chat needs no second yes. Commands, files, messages and other computers still do.
  const isPlainRequest =
    params.ownerIsAsking === true &&
    !hasShell &&
    !hasWriteFile &&
    !hasIm &&
    !hasRemote &&
    !hasSubpipeline &&
    !hasUnresolvedSub

  if (auth.manageEventRules) {
    // Nobody asked for it and others rely on it: the owner says yes first, as they did when it was switched on.
    const dropsWhatOthersUse =
      request.action === 'pipeline.delete' &&
      request.pipelineUsedByOthers === true &&
      params.ownerIsAsking !== true
    if (dropsWhatOthersUse || ((hasSchedule || hasUnresolvedSub) && !isPlainRequest)) {
      return { verdict: 'propose', ...authMeta, authorizedByBotId: null, delegationId: null }
    }
    return (hasShell || hasWriteFile || hasRemote) && auth.requiresOwnerApprovalForShellRules
      ? { verdict: 'propose', ...authMeta, authorizedByBotId: null, delegationId: null }
      : direct()
  }

  if (
    auth.manageScopedEventRules &&
    !hasShell &&
    !hasWriteFile &&
    !hasIm &&
    (!hasShared || (isPlainRequest && request.pipelineSharesOnlyCards === true)) &&
    (!hasSchedule || isPlainRequest) &&
    !hasSubpipeline &&
    !hasRemote &&
    !hasUnresolvedSub
  ) {
    const subtree = new Set([bot.id, ...listSubtreeBotIds(bots, bot.id, departments)])
    const byName = new Map(bots.map((b) => [b.name.trim().toLowerCase(), b.id]))
    const existingOwnerOk =
      request.pipelineExistingOwnerBotId === undefined
        ? true
        : Boolean(
            request.pipelineExistingOwnerBotId && subtree.has(request.pipelineExistingOwnerBotId)
          )
    const nextOwnerOk = !request.pipelineOwnerBotId || subtree.has(request.pipelineOwnerBotId)
    const targets = request.pipelineBotTargets ?? []
    const withinTree =
      existingOwnerOk &&
      nextOwnerOk &&
      targets.every((t) => {
        const lower = t.trim().toLowerCase()
        const resolved = subtree.has(t) ? t : byName.get(lower)
        return Boolean(resolved && subtree.has(resolved))
      })
    if (withinTree) {
      return direct()
    }
  }

  // An employee may delete a plain workflow that it owns when nobody else uses it; if others rely on it,
  // raise a matter-specific `pipeline.delete` approval proposal instead of deleting silently.
  if (
    request.action === 'pipeline.delete' &&
    request.pipelineExistingOwnerBotId === bot.id &&
    !hasShell &&
    !hasWriteFile &&
    !hasIm &&
    !hasRemote
  ) {
    if (
      request.pipelineUsedByOthers === false &&
      !hasSchedule &&
      !hasSubpipeline &&
      !hasUnresolvedSub
    ) {
      return direct()
    }
    return { verdict: 'propose', ...authMeta, authorizedByBotId: null, delegationId: null }
  }

  // "Every Monday, sum up this file": a plan with steps for nobody but its author, asked for by the owner in this
  // chat. It is only handed in; nothing is saved or runs before the owner says yes to it.
  const targets = request.pipelineBotTargets ?? []
  const ownName = bot.name.trim().toLowerCase()
  const nameIsUnique = bots.filter((b) => b.name.trim().toLowerCase() === ownName).length === 1
  const isForThemselves =
    targets.length > 0 &&
    targets.every((t) => t === bot.id || (nameIsUnique && t.trim().toLowerCase() === ownName)) &&
    (!request.pipelineOwnerBotId || request.pipelineOwnerBotId === bot.id) &&
    (request.pipelineExistingOwnerBotId === undefined ||
      request.pipelineExistingOwnerBotId === bot.id)
  if (
    request.action === 'pipeline.upsert' &&
    isPlainRequest &&
    isForThemselves &&
    (!hasShared || request.pipelineSharesOnlyCards === true)
  ) {
    return { verdict: 'propose', ...authMeta, authorizedByBotId: null, delegationId: null }
  }

  return deny(
    `${bot.name} is not authorized to set up or change this workflow. You may hand in a plan of your own when the owner asks for it in this chat and every step is yours, without commands, files or messages to others. For anything else, ask your manager or the Chief of Staff. If refused, tell the owner plainly — never quietly substitute a scheduled task or other workaround.`
  )
}
