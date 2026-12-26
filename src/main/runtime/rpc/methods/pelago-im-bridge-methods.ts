// Owner-only RPC methods for Pelago IM Remote Control Bridge (`pelago.im.*`).
import { redactSecretLike } from '../../../../shared/crash-reporting/crash-report-redaction'
import {
  PelagoImApproveBlockedSenderParams,
  PelagoImCreateEmailDraftParams,
  PelagoImDeleteEmailDraftParams,
  PelagoImDiagnoseParams,
  PelagoImDismissBlockedSenderParams,
  PelagoImExportEmailDraftParams,
  PelagoImIngestEmailParams,
  PelagoImListEmailDraftsParams,
  PelagoImListEmailInboxParams,
  PelagoImReconnectParams,
  PelagoImRevokePairingParams,
  PelagoImSendBriefingParams,
  PelagoImStartPairingParams,
  PelagoImStatusParams,
  PelagoImTestSendParams,
  PelagoImUpdateDingTalkParams,
  PelagoImUpdateEmailDraftParams,
  PelagoImUpdateFeishuParams,
  PelagoImUpdateTelegramParams,
  PelagoImUpdateVoiceParams,
  PelagoImUpdateWeixinParams,
  PelagoImWeixinQrParams
} from '../../../../shared/im-bridge/im-bridge-rpc-params'
import {
  LastGoodHandEditedError,
  LastGoodUnreadableError
} from '../../../model-fabric/lastgood-json-file'
import { assertHostDesktopOwner } from './bots-caller-gates'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

const OWNER_REFUSAL = 'Only the desktop owner can configure, pair, or inspect IM Bridge channels.'
const PATH_LIKE_RE = /(?:[A-Za-z]:\\|\/(?:Users|home|var|etc|tmp|opt)\/)[^\s"'`]+/g
const URL_CRED_OR_QUERY_RE =
  /\b(https?|wss?):\/\/(?:[^/\s@]+@)?([^/\s?#]+(?:\/[^\s?#]*)?)(\?[^\s#]*)?/gi

function requireImBridgeOwner(context: RpcContext): void {
  assertHostDesktopOwner(context, OWNER_REFUSAL)
}

function mapImBridgeError(error: unknown): never {
  if (error instanceof InvalidArgumentError) {
    throw error
  }
  if (error instanceof LastGoodHandEditedError) {
    throw new InvalidArgumentError(
      'IM Bridge config file contains invalid hand-edited JSON; fix or remove it to proceed.'
    )
  }
  if (error instanceof LastGoodUnreadableError) {
    throw new InvalidArgumentError(
      'IM Bridge config or encrypted secret vault could not be read on this host.'
    )
  }
  const raw = error instanceof Error ? error.message : 'IM Bridge operation failed.'
  const withoutUrlSecrets = raw.replace(
    URL_CRED_OR_QUERY_RE,
    (_m, scheme: string, hostPath: string, query?: string) =>
      `${scheme}://${hostPath}${query ? '?[REDACTED]' : ''}`
  )
  const sanitized = redactSecretLike(withoutUrlSecrets)
    .replace(PATH_LIKE_RE, '<path>')
    .slice(0, 300)
  throw new InvalidArgumentError(sanitized || 'IM Bridge operation failed.')
}

export const PELAGO_IM_BRIDGE_METHODS = [
  defineMethod({
    name: 'pelago.im.status',
    permission: 'accounts-admin',
    params: PelagoImStatusParams,
    handler: async (_params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.getSnapshot().catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.updateFeishu',
    permission: 'accounts-admin',
    params: PelagoImUpdateFeishuParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.updateFeishu(params).catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.updateTelegram',
    permission: 'accounts-admin',
    params: PelagoImUpdateTelegramParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.updateTelegram(params).catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.startPairing',
    permission: 'accounts-admin',
    params: PelagoImStartPairingParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.startPairing(params.channel).catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.revokePairing',
    permission: 'accounts-admin',
    params: PelagoImRevokePairingParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.revokePairing(params.channel).catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.testSend',
    permission: 'accounts-admin',
    params: PelagoImTestSendParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge
        .testSend(params.channel, params.message)
        .catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.sendBriefing',
    permission: 'accounts-admin',
    params: PelagoImSendBriefingParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.sendBriefing(params.channel).catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.reconnect',
    permission: 'accounts-admin',
    params: PelagoImReconnectParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.reconnect(params.channel).catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.diagnose',
    permission: 'accounts-admin',
    params: PelagoImDiagnoseParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.diagnose(params.channel).catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.updateVoice',
    permission: 'accounts-admin',
    params: PelagoImUpdateVoiceParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.updateVoice(params).catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.approveBlockedSender',
    permission: 'accounts-admin',
    params: PelagoImApproveBlockedSenderParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.approveBlockedSender(params).catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.dismissBlockedSender',
    permission: 'accounts-admin',
    params: PelagoImDismissBlockedSenderParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.dismissBlockedSender(params).catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.updateDingTalk',
    permission: 'accounts-admin',
    params: PelagoImUpdateDingTalkParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.updateDingTalk(params).catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.updateEmailDraft',
    permission: 'accounts-admin',
    params: PelagoImUpdateEmailDraftParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.updateEmailDraft(params).catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.listEmailDrafts',
    permission: 'accounts-admin',
    params: PelagoImListEmailDraftsParams,
    handler: async (_params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.extended.listEmailDrafts().catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.createEmailDraft',
    permission: 'accounts-admin',
    params: PelagoImCreateEmailDraftParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.extended.emailService
        .createDraft({ ...params, actor: 'human' })
        .catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.deleteEmailDraft',
    permission: 'accounts-admin',
    params: PelagoImDeleteEmailDraftParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return {
        deleted: await context.runtime.imBridge.extended.emailService
          .deleteDraft(params.draftId)
          .catch(mapImBridgeError)
      }
    }
  }),

  defineMethod({
    name: 'pelago.im.exportEmailDraft',
    permission: 'accounts-admin',
    params: PelagoImExportEmailDraftParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      const eml = await context.runtime.imBridge.extended.emailService
        .exportDraftAsEml(params.draftId)
        .catch(mapImBridgeError)
      return { draftId: params.draftId, eml }
    }
  }),

  defineMethod({
    name: 'pelago.im.ingestEmail',
    permission: 'accounts-admin',
    params: PelagoImIngestEmailParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.extended.emailService
        .ingestEmail(params)
        .catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.listEmailInbox',
    permission: 'accounts-admin',
    params: PelagoImListEmailInboxParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.extended.emailService
        .listInbox(params.limit)
        .catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.updateWeixin',
    permission: 'accounts-admin',
    params: PelagoImUpdateWeixinParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.updateWeixin(params).catch(mapImBridgeError)
    }
  }),

  defineMethod({
    name: 'pelago.im.weixinQr',
    permission: 'accounts-admin',
    params: PelagoImWeixinQrParams,
    handler: async (params, context) => {
      requireImBridgeOwner(context)
      return context.runtime.imBridge.extended.handleWeixinQrAction(params.action).catch(mapImBridgeError)
    }
  })
] as const
