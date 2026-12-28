import {
  WebhookCallShow,
  WebhookCalls,
  WebhookCard,
  WebhookCheck,
  WebhookDelete,
  WebhookPause,
  WebhookReveal,
  WebhookRotate,
  WebhookSample,
  WebhookSecret,
  WebhooksList
} from '../../../../shared/rpc-contract/webhooks-params'
import { deleteAutomationRecordingCancelledWait } from '../../../bots/bot-wait-cancel'
import type { WebhookHostService } from '../../../webhooks/webhook-host-service'
import { dropWebhookRule } from '../../../webhooks/webhook-hooks'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { defineMethod } from '../core'
import {
  assertBotManagementOwner,
  assertHostDesktopOwner,
  assertNonBrowserNonPluginCaller
} from './bots-caller-gates'

const WEBHOOK_SECRET_OWNER_REFUSAL =
  'Only the desktop owner can reveal, rotate, or set webhook secrets.'
const WEBHOOK_MANAGE_OWNER_REFUSAL = 'Only the owner can pause, delete, or sample webhooks.'
const WEBHOOK_READ_REFUSAL = 'Only the owner or an authorized local caller can inspect webhooks.'

export const WEBHOOKS_UNAVAILABLE_MESSAGE =
  'Cloud webhooks are unavailable in Local-First mode. Enable Settings -> Advanced -> Cloud Compatibility to use cloud webhooks, or use local Event Rules (`pelago event rules list`) and SOP Schedules for local triggers.'

export class WebhooksUnavailableError extends Error {
  readonly code = 'webhooks_unavailable' as const

  constructor(message = WEBHOOKS_UNAVAILABLE_MESSAGE) {
    super(message)
    this.name = 'WebhooksUnavailableError'
  }
}

function webhooks(runtime: OrcaRuntimeService): WebhookHostService {
  const service = runtime.getWebhooks()
  if (!service) {
    throw new WebhooksUnavailableError()
  }
  return service
}

// No CLI command or agent tool calls reveal, rotate or secret: keys stay out of transcripts.
export const WEBHOOK_METHODS = [
  defineMethod({
    name: 'webhooks.list',
    permission: 'workspace',
    params: WebhooksList,
    handler: async ({ botId }, context) => {
      assertNonBrowserNonPluginCaller(context, WEBHOOK_READ_REFUSAL)
      return { hooks: await webhooks(context.runtime).list(botId) }
    }
  }),
  defineMethod({
    name: 'webhooks.card',
    permission: 'workspace',
    params: WebhookCard,
    handler: async ({ hookId }, context) => {
      assertNonBrowserNonPluginCaller(context, WEBHOOK_READ_REFUSAL)
      return webhooks(context.runtime).card(hookId)
    }
  }),
  defineMethod({
    name: 'webhooks.calls',
    permission: 'workspace',
    params: WebhookCalls,
    handler: async ({ hookId }, context) => {
      assertNonBrowserNonPluginCaller(context, WEBHOOK_READ_REFUSAL)
      return { calls: await webhooks(context.runtime).calls(hookId) }
    }
  }),
  defineMethod({
    name: 'webhooks.call',
    permission: 'workspace',
    params: WebhookCallShow,
    handler: async ({ hookId, callId }, context) => {
      assertNonBrowserNonPluginCaller(context, WEBHOOK_READ_REFUSAL)
      return webhooks(context.runtime).callText(hookId, callId)
    }
  }),
  defineMethod({
    name: 'webhooks.check',
    permission: 'workspace',
    params: WebhookCheck,
    handler: async ({ hookId, filters }, context) => {
      assertNonBrowserNonPluginCaller(context, WEBHOOK_READ_REFUSAL)
      return webhooks(context.runtime).check(hookId, filters)
    }
  }),
  defineMethod({
    name: 'webhooks.sample',
    permission: 'workspace',
    params: WebhookSample,
    handler: async ({ hookId, operationId }, context) => {
      assertBotManagementOwner(context, WEBHOOK_MANAGE_OWNER_REFUSAL)
      return webhooks(context.runtime).sample(hookId, operationId)
    }
  }),
  defineMethod({
    name: 'webhooks.pause',
    permission: 'workspace',
    params: WebhookPause,
    // One hook per automation, so pausing either is the same. pending: the cloud hasn't confirmed yet.
    handler: async ({ hookId, paused }, context) => {
      assertBotManagementOwner(context, WEBHOOK_MANAGE_OWNER_REFUSAL)
      const automation = webhooks(context.runtime).automationOf(hookId)
      await context.runtime.updateAutomation(automation.id, { enabled: !paused })
      return { paused, pending: await webhooks(context.runtime).lifecyclePending(hookId) }
    }
  }),
  defineMethod({
    name: 'webhooks.delete',
    permission: 'workspace',
    params: WebhookDelete,
    handler: async ({ hookId }, context) => {
      assertBotManagementOwner(context, WEBHOOK_MANAGE_OWNER_REFUSAL)
      // The cloud deletes the hook once nothing here lists its rule.
      await dropWebhookRule<Promise<unknown>>(webhooks(context.runtime).automationOf(hookId), {
        setTriggers: (id, on) => context.runtime.updateAutomation(id, { on }),
        remove: (id) => deleteAutomationRecordingCancelledWait(context.runtime, id, undefined)
      })
      return { removed: true, pending: await webhooks(context.runtime).lifecyclePending(hookId) }
    }
  }),
  defineMethod({
    name: 'webhooks.reveal',
    permission: 'workspace',
    params: WebhookReveal,
    handler: async ({ hookId }, context) => {
      assertHostDesktopOwner(context, WEBHOOK_SECRET_OWNER_REFUSAL)
      return webhooks(context.runtime).reveal(hookId)
    }
  }),
  defineMethod({
    name: 'webhooks.rotate',
    permission: 'workspace',
    params: WebhookRotate,
    handler: async ({ hookId, ...body }, context) => {
      assertHostDesktopOwner(context, WEBHOOK_SECRET_OWNER_REFUSAL)
      return webhooks(context.runtime).rotate(hookId, body)
    }
  }),
  defineMethod({
    name: 'webhooks.secret',
    permission: 'workspace',
    params: WebhookSecret,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, WEBHOOK_SECRET_OWNER_REFUSAL)
      return webhooks(context.runtime).setSecret(params)
    }
  })
]
