// RPC methods for delegation Q&A and live progress: ask, answer, progress, and questions list.
import {
  PelagoDelegationAnswerParams,
  PelagoDelegationAskParams,
  PelagoDelegationProgressParams,
  PelagoDelegationQuestionsListParams
} from '../../../../shared/ztc-bots/pelago-delegation-question-contract'
import { isOrgAncestor } from '../../../../shared/ztc-bots/pelago-org-tree'
import { LOOK_AROUND_REFUSAL, REPLY_ONLY_REFUSAL } from '../../../bots/bot-look-around-policy'
import { botTurnFor } from '../../../bots/bot-turn-for'
import { isNoteForOthers } from '../../../bots/pelago-org/pelago-colleague-task-chat'
import {
  isLocalHumanCliCaller,
  resolveCallerBotFromRpc
} from '../../../bots/pelago-org/pelago-governance-runtime-auth'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { assertHumanOwner, assertNonBrowserNonPluginCaller } from './bots-caller-gates'

async function resolveMutationCaller(
  context: RpcContext,
  params: { callerSessionId?: string; botToken?: string },
  operation: string,
  options: { requireBot?: boolean } = {}
) {
  assertNonBrowserNonPluginCaller(
    context,
    `${operation} requires the owner desktop or a verified local bot session.`
  )
  const resolved = resolveCallerBotFromRpc(context, params)
  if (!resolved.callerBot) {
    if (options.requireBot) {
      throw new InvalidArgumentError(
        `${operation} must be called from an active verified bot session.`
      )
    }
    if (resolved.isAgent || isLocalHumanCliCaller(context, params, resolved)) {
      throw new InvalidArgumentError(
        `${operation} must be done in Pelago on the desktop host (or from a verified local bot session), not from the command line.`
      )
    }
    assertHumanOwner(
      context,
      `${operation} requires the owner desktop or a verified local bot session.`
    )
    return { callerBot: null, verifiedSessionId: undefined }
  }
  const { callerBot, verifiedSessionId } = resolved
  if (verifiedSessionId) {
    if (context.runtime.lookAround?.botOfTidyUp?.(verifiedSessionId)) {
      throw new InvalidArgumentError(REPLY_ONLY_REFUSAL)
    }
    if (context.runtime.lookAround?.botOfLook?.(verifiedSessionId)) {
      throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
    }
  }
  if (callerBot.paused) {
    throw new InvalidArgumentError(`Paused bot "${callerBot.name}" cannot call ${operation}.`)
  }
  const turnFor = verifiedSessionId
    ? await botTurnFor(context.runtime, verifiedSessionId, { verifiedSessionId })
    : 'none'
  if (turnFor !== 'owner') {
    throw new InvalidArgumentError(
      `${operation} requires verified owner turn provenance (blocked for external triggers).`
    )
  }
  return { callerBot, verifiedSessionId }
}

export const PELAGO_DELEGATION_QUESTION_METHODS = [
  defineMethod({
    name: 'bots.delegation.ask',
    permission: 'workspace',
    params: PelagoDelegationAskParams,
    handler: async (params, context) => {
      assertNonBrowserNonPluginCaller(
        context,
        'bots.delegation.ask requires the owner desktop or a verified local bot session.'
      )
      const { callerBot, verifiedSessionId } = await resolveMutationCaller(
        context,
        params,
        'bots.delegation.ask'
      )
      try {
        return await context.runtime.pelagoOrg.supervisor.askQuestion({
          callerBot,
          callerSessionId: verifiedSessionId,
          delegationId: params.delegationId,
          questionId: params.questionId,
          question: params.question,
          options: params.options
        })
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),

  defineMethod({
    name: 'bots.delegation.answer',
    permission: 'workspace',
    params: PelagoDelegationAnswerParams,
    handler: async (params, context) => {
      assertNonBrowserNonPluginCaller(
        context,
        'bots.delegation.answer requires the owner desktop or a verified local bot session.'
      )
      const { callerBot, verifiedSessionId } = await resolveMutationCaller(
        context,
        params,
        'bots.delegation.answer'
      )
      try {
        return await context.runtime.pelagoOrg.supervisor.answerQuestion({
          callerBot,
          callerSessionId: verifiedSessionId,
          questionId: params.questionId,
          text: params.text
        })
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),

  defineMethod({
    name: 'bots.delegation.progress',
    permission: 'workspace',
    params: PelagoDelegationProgressParams,
    handler: async (params, context) => {
      assertNonBrowserNonPluginCaller(
        context,
        'bots.delegation.progress requires an active verified local bot session.'
      )
      const { callerBot, verifiedSessionId } = await resolveMutationCaller(
        context,
        params,
        'bots.delegation.progress',
        { requireBot: true }
      )
      try {
        const about = { callerBot: callerBot!, callerSessionId: verifiedSessionId, delegationId: params.delegationId }
        if (params.tellsEveryone || params.agreement || (await isNoteForOthers(context.runtime.pelagoOrg.store(), about))) {
          const told = await context.runtime.pelagoOrg.supervisor.changeOrder({
            callerBot: callerBot!,
            callerSessionId: verifiedSessionId,
            delegationId: params.delegationId,
            note: params.note,
            agreement: params.agreement,
            isOnlyNote: !params.tellsEveryone && !params.agreement
          })
          return { ok: true, ...told }
        }
        const delegation = await context.runtime.pelagoOrg.supervisor.recordProgress({
          callerBot: callerBot!,
          callerSessionId: verifiedSessionId,
          delegationId: params.delegationId,
          note: params.note
        })
        return { ok: true, delegation }
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),

  defineMethod({
    name: 'bots.delegation.questions',
    permission: 'workspace',
    params: PelagoDelegationQuestionsListParams,
    handler: async (params, context) => {
      assertNonBrowserNonPluginCaller(
        context,
        'bots.delegation.questions requires the owner desktop or a verified local bot session.'
      )
      const resolved = resolveCallerBotFromRpc(context, params)
      if (
        resolved.isAgent &&
        !resolved.callerBot &&
        !isLocalHumanCliCaller(context, params, resolved)
      ) {
        throw new InvalidArgumentError(
          'bots.delegation.questions requires the owner desktop/CLI or a verified local bot session.'
        )
      }
      if (resolved.callerBot) {
        if (resolved.callerBot.paused) {
          throw new InvalidArgumentError(
            `Paused bot "${resolved.callerBot.name}" cannot call bots.delegation.questions.`
          )
        }
        const turnFor = resolved.verifiedSessionId
          ? await botTurnFor(context.runtime, resolved.verifiedSessionId, {
              verifiedSessionId: resolved.verifiedSessionId
            })
          : 'none'
        if (turnFor !== 'owner') {
          throw new InvalidArgumentError(
            'bots.delegation.questions requires verified owner turn provenance.'
          )
        }
      }
      const all = await context.runtime.pelagoOrg.listDelegationQuestions({
        delegationId: params.delegationId,
        openOnly: params.openOnly,
        ownerOnly: params.ownerOnly,
        limit: params.limit ?? 50
      })
      if (!resolved.callerBot) {
        return { questions: all }
      }
      const callerBot = resolved.callerBot
      const bots = context.runtime.bots?.list?.() ?? []
      const departments = context.runtime.pelagoOrg.listDepartments
        ? await context.runtime.pelagoOrg.listDepartments().catch(() => [])
        : []
      const scoped = all.filter(
        (q) =>
          q.askerBotId === callerBot.id ||
          q.currentTargetBotId === callerBot.id ||
          Boolean(q.askerBotId && isOrgAncestor(bots, callerBot.id, q.askerBotId, departments))
      )
      return { questions: scoped }
    }
  })
] as const
