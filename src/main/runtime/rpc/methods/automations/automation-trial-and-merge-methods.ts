// RPC methods for accepting/discarding automation trials and merging/undoing duplicate automations.
import {
  AutomationMerge,
  AutomationMergeUndo,
  AutomationTrialAccept,
  AutomationTrialDiscard,
  AutomationTrialRun
} from '../../../../../shared/rpc-contract/automations/automation-params'
import {
  acceptAutomationTrial,
  discardAutomationTrial
} from '../../../../automations/automation-trial'
import { LOOK_AROUND_REFUSAL, REPLY_ONLY_REFUSAL } from '../../../../bots/bot-look-around-policy'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../../core'
import { automationForClient } from '../../google-rules-for-client'
import { getContextBotCliAuth } from '../../server/bot-cli-auth-tokens'
import {
  assertHumanOwner,
  assertNonBrowserNonPluginCaller,
  isPairedBrowserCaller,
  resolveBotForBotCliSession
} from '../bots-caller-gates'

const TRIAL_ACCEPT_REFUSAL =
  'Only the owner or an authorized employee session (after owner confirmation) can activate a trialed automation.'

function resolveTrialAcceptor(context: RpcContext, callerSessionId?: string) {
  if (
    !context.caller ||
    isPairedBrowserCaller(context) ||
    (context.caller.kind === 'paired-device' && context.caller.agent === true) ||
    context.plugin
  ) {
    throw new InvalidArgumentError(TRIAL_ACCEPT_REFUSAL)
  }
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth !== null && botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError(TRIAL_ACCEPT_REFUSAL)
  }
  if (botCliAuth?.kind === 'session') {
    if (callerSessionId && callerSessionId !== botCliAuth.sessionId) {
      throw new InvalidArgumentError(
        'callerSessionId does not match the authenticated bot session.'
      )
    }
    if (context.runtime.lookAround?.botOfTidyUp?.(botCliAuth.sessionId)) {
      throw new InvalidArgumentError(REPLY_ONLY_REFUSAL)
    }
    if (context.runtime.lookAround?.botOfLook?.(botCliAuth.sessionId)) {
      throw new InvalidArgumentError(LOOK_AROUND_REFUSAL)
    }
    const bot = resolveBotForBotCliSession(context.runtime, botCliAuth.sessionId, undefined)
    if (!bot) {
      throw new InvalidArgumentError(TRIAL_ACCEPT_REFUSAL)
    }
    if (bot.paused) {
      throw new InvalidArgumentError(`${bot.name} is paused and cannot activate scheduled tasks.`)
    }
    return { kind: 'employee' as const, bot, sessionId: botCliAuth.sessionId }
  }
  assertHumanOwner(context, TRIAL_ACCEPT_REFUSAL)
  return { kind: 'owner' as const }
}

export const AUTOMATION_TRIAL_AND_MERGE_METHODS = [
  defineMethod({
    name: 'automation.trial.run',
    permission: 'workspace',
    params: AutomationTrialRun,
    handler: async (params, context) => {
      assertHumanOwner(context, 'Only the owner can run an automation trial directly.')
      try {
        const run = await context.runtime.runAutomationTrial(
          params.id,
          params.expectedOwner,
          params.trialKind ? { trialKind: params.trialKind } : undefined
        )
        const automation = context.runtime.showAutomation(params.id, params.expectedOwner)
        return {
          run,
          automation: automationForClient(automation, context)
        }
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),
  defineMethod({
    name: 'automation.trial.accept',
    permission: 'workspace',
    params: AutomationTrialAccept,
    handler: async (params, context) => {
      assertNonBrowserNonPluginCaller(context, 'automation.trial.accept')
      const by = resolveTrialAcceptor(context, params.callerSessionId)
      try {
        const automation = await acceptAutomationTrial(context.runtime, {
          id: params.id,
          by,
          expectedOwner: params.expectedOwner
        })
        return { automation: automationForClient(automation, context) }
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),
  defineMethod({
    name: 'automation.trial.discard',
    permission: 'workspace',
    params: AutomationTrialDiscard,
    handler: async (params, context) => {
      assertHumanOwner(context, 'Only the owner can discard a pending automation trial.')
      const automation = await discardAutomationTrial(context.runtime, {
        id: params.id,
        expectedOwner: params.expectedOwner
      })
      return { automation: automationForClient(automation, context) }
    }
  }),
  defineMethod({
    name: 'automation.merge',
    permission: 'workspace',
    params: AutomationMerge,
    handler: async (params, context) => {
      assertHumanOwner(context, 'Only the owner can merge duplicate scheduled tasks.')
      try {
        const result = await context.runtime.mergeAutomations({
          primaryId: params.primaryId,
          duplicateIds: params.duplicateIds,
          combinedRrule: params.combinedRrule
        })
        return {
          ...result,
          automation: automationForClient(result.automation, context)
        }
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  }),
  defineMethod({
    name: 'automation.mergeUndo',
    permission: 'workspace',
    params: AutomationMergeUndo,
    handler: async (params, context) => {
      assertHumanOwner(context, 'Only the owner can undo a scheduled task merge.')
      try {
        const result = await context.runtime.undoMergeAutomations({
          ...(params.mergeId ? { mergeId: params.mergeId } : {}),
          ...(params.automationId ? { automationId: params.automationId } : {}),
          ...(params.confirmDiscardEdits ? { confirmDiscardEdits: true } : {})
        })
        return {
          ...result,
          automations: result.automations.map((entry) => automationForClient(entry, context))
        }
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  })
] as const
