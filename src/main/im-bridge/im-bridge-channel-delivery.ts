// Outbound message/card delivery & Feishu/Telegram callback decoders for IM Bridge transports.
import { redactSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { buildFeishuCard20, type FeishuCardTemplate } from './feishu-card-builder'
import { isFeishuCardFallbackAllowed, isFeishuReplyFallbackAllowed } from './feishu-api-diagnostics'
import { isSilentReplySentinel } from './telegram-group-guard'
import { shouldSendAsRichMessage } from './telegram-rich-message'
import { sanitizeImInlineText } from './im-bridge-command-format'
import type { FeishuRestClient } from './feishu-rest-client'
import type { FeishuCardActionResponse } from './feishu-ws-client'
import { toJsonRecord } from './feishu-ws-frame-reassembler'
import type { ImCallbackTapOutcome } from './im-bridge-approval-sync'
import {
  renderFeishuApprovalCard,
  renderTelegramApprovalMessage,
  type ImRenderedCardPayload
} from './im-bridge-prompt-cards'
import type {
  TelegramBotClient,
  TelegramBotCommand,
  TelegramCallbackQuery
} from './telegram-bot-client'

export const TELEGRAM_IM_BOT_COMMANDS: readonly TelegramBotCommand[] = [
  { command: 'status', description: 'Show company employees & pending approvals' },
  { command: 'briefing', description: 'AI executive briefing or fast 24h/7d operating digest' },
  { command: 'approvals', description: 'List & re-send pending approval cards' },
  { command: 'to', description: 'Switch default target employee' },
  { command: 'stop', description: 'Cancel active turn on target employee' },
  { command: 'model', description: 'Inspect or switch employee model' },
  { command: 'pipeline', description: 'List, run, or inspect SOP pipelines' },
  { command: 'help', description: 'Show Pelago remote control commands' }
]

export type ActiveImClients = {
  feishuRest: FeishuRestClient | null
  telegram: TelegramBotClient | null
  markOutbound: (channel: ImBridgeChannelId) => void
}

const URL_CRED_OR_QUERY_RE =
  /\b(https?|wss?):\/\/(?:[^/\s@]+@)?([^/\s?#]+(?:\/[^\s?#]*)?)(\?[^\s#]*)?/gi

export function scrubImTransportError(raw: string): string {
  const withoutUrlSecrets = raw.replace(
    URL_CRED_OR_QUERY_RE,
    (_m, scheme: string, hostPath: string, query?: string) =>
      `${scheme}://${hostPath}${query ? '?[REDACTED]' : ''}`
  )
  return sliceAtCodeUnitLimit(redactSecretLike(withoutUrlSecrets), 300)
}

export function feishuTemplateForSeverity(
  severity: 'info' | 'warning' | 'critical'
): FeishuCardTemplate {
  return severity === 'critical' ? 'red' : severity === 'warning' ? 'orange' : 'blue'
}

export async function dispatchFeishuCardCallback(
  payload: Record<string, unknown>,
  onCallbackTap: (input: {
    channel: ImBridgeChannelId
    senderUserId: string
    chatId?: string
    messageId?: string
    token: string
  }) => Promise<ImCallbackTapOutcome>,
  markInbound: () => void
): Promise<FeishuCardActionResponse> {
  const event = toJsonRecord(payload.event) ?? payload
  const operator = toJsonRecord(event.operator)
  const action = toJsonRecord(event.action)
  const actionVal = toJsonRecord(action?.value)
  const context = toJsonRecord(event.context)
  const openId = typeof operator?.open_id === 'string' ? operator.open_id.trim() : ''
  const chatId = typeof context?.open_chat_id === 'string' ? context.open_chat_id.trim() : undefined
  const messageId =
    typeof context?.open_message_id === 'string' ? context.open_message_id.trim() : undefined
  const token = typeof actionVal?.t === 'string' ? actionVal.t.trim() : ''
  if (!openId || !token) {
    return { toast: { type: 'warning', content: 'Invalid action payload.' } }
  }
  const outcome = await onCallbackTap({
    channel: 'feishu',
    senderUserId: openId,
    ...(chatId ? { chatId } : {}),
    ...(messageId ? { messageId } : {}),
    token
  })
  if (outcome.toastText !== 'Unauthorized action.') {
    markInbound()
  }
  return {
    toast: { type: outcome.toastType, content: outcome.toastText },
    ...(outcome.updatedCard
      ? { card: { type: 'raw', data: renderFeishuApprovalCard(outcome.updatedCard) } }
      : {})
  }
}

export async function dispatchTelegramCallbackQuery(
  tg: TelegramBotClient | null,
  cq: TelegramCallbackQuery,
  onCallbackTap: (input: {
    channel: ImBridgeChannelId
    senderUserId: string
    chatId?: string
    messageId?: string
    token: string
  }) => Promise<ImCallbackTapOutcome>,
  markInbound: () => void
): Promise<void> {
  if (!tg) {
    return
  }
  const token = (cq.data ?? '').trim()
  const chatId = cq.message?.chat.id !== undefined ? String(cq.message.chat.id) : undefined
  const messageId = cq.message?.message_id !== undefined ? String(cq.message.message_id) : undefined
  if (!token) {
    await tg.answerCallbackQuery(cq.id, 'Invalid action.').catch(() => undefined)
    return
  }
  let outcome: ImCallbackTapOutcome
  try {
    outcome = await onCallbackTap({
      channel: 'telegram',
      senderUserId: String(cq.from.id),
      ...(chatId ? { chatId } : {}),
      ...(messageId ? { messageId } : {}),
      token
    })
  } catch {
    // Return generic message on unverified throw so internal exceptions never leak.
    await tg.answerCallbackQuery(cq.id, 'Action failed.').catch(() => undefined)
    return
  }
  if (outcome.toastText !== 'Unauthorized action.') {
    markInbound()
  }
  await tg.answerCallbackQuery(cq.id, outcome.toastText).catch(() => undefined)
  if (outcome.updatedCard && cq.message) {
    const rendered = renderTelegramApprovalMessage(outcome.updatedCard)
    await tg
      .editMessageText(cq.message.chat.id, cq.message.message_id, rendered.text, {
        markdown: true,
        buttons: rendered.buttons
      })
      .catch(() => undefined)
  }
}

export async function deliverImTextOrMarkdown(
  clients: ActiveImClients,
  input: {
    channel: ImBridgeChannelId
    dmChatId: string
    replyToMessageId?: string
    replyInThread?: boolean
    onFeishuThreadCreated?: (chatId: string, parentMessageId: string, threadId: string) => void
    onTelegramReplySent?: (chatId: string) => void
    title?: string
    text: string
    markdown?: boolean
    template?: FeishuCardTemplate
  }
): Promise<string | null> {
  if (isSilentReplySentinel(input.text)) {
    return null
  }
  if (input.channel === 'feishu') {
    const rest = clients.feishuRest
    if (!rest) { return null }
    let res: { messageId: string; threadId?: string }
    const replyOpts = input.replyInThread ? { replyInThread: true } : undefined
    if (input.markdown || input.title) {
      const fallbackPlain = input.title ? `${input.title}\n\n${input.text}` : input.text
      try {
        const card = buildFeishuCard20({ title: input.title ?? 'Pelago', markdown: input.text, template: input.template ?? 'blue' })
        res = input.replyToMessageId
          ? await rest.replyMessage(input.replyToMessageId, 'interactive', card, undefined, replyOpts).catch((e) => {
              if (!isFeishuReplyFallbackAllowed(e)) { throw e }
              return rest.sendInteractiveCard(input.dmChatId, card)
            })
          : await rest.sendInteractiveCard(input.dmChatId, card)
      } catch (cardErr) {
        if (!isFeishuCardFallbackAllowed(cardErr)) { throw cardErr }
        res = await rest.sendTextMessage(input.dmChatId, fallbackPlain)
      }
    } else if (input.replyToMessageId) {
      res = await rest.replyMessage(input.replyToMessageId, 'text', { text: input.text }, undefined, replyOpts).catch((e) => {
        if (!isFeishuReplyFallbackAllowed(e)) { throw e }
        return rest.sendTextMessage(input.dmChatId, input.text)
      })
    } else {
      res = await rest.sendTextMessage(input.dmChatId, input.text)
    }
    if (res.threadId && input.replyToMessageId && input.replyInThread) {
      input.onFeishuThreadCreated?.(input.dmChatId, input.replyToMessageId, res.threadId)
    }
    clients.markOutbound('feishu')
    return res.messageId || null
  }
  if (!clients.telegram) {
    return null
  }
  const safeTitle = input.title ? sanitizeImInlineText(input.title, 120) : ''
  const body = safeTitle ? `**${safeTitle}**\n\n${input.text}` : input.text
  const replyNum =
    input.replyToMessageId && /^\d+$/.test(input.replyToMessageId)
      ? Number.parseInt(input.replyToMessageId, 10)
      : undefined
  const useRich = Boolean(input.markdown || input.title) && shouldSendAsRichMessage(body)
  const res = useRich
    ? await clients.telegram.sendRichMessage(input.dmChatId, body, replyNum ? { replyToMessageId: replyNum } : undefined)
    : await clients.telegram.sendMessage(input.dmChatId, body, { markdown: Boolean(input.markdown || input.title), ...(replyNum ? { replyToMessageId: replyNum } : {}) })
  clients.markOutbound('telegram')
  input.onTelegramReplySent?.(input.dmChatId)
  return res.messageId ? String(res.messageId) : null
}

function formatApprovalCardPlainTextFallback(card: ImRenderedCardPayload): string {
  const parts = [`[${card.title}]`, card.markdown]
  if (card.actions.length > 0) {
    parts.push(`Actions: ${card.actions.map((a) => a.label).join(' / ')} (open Pelago Desktop or send /approvals)`)
  }
  if (card.footerNote) {
    parts.push(card.footerNote)
  }
  return sliceAtCodeUnitLimit(parts.filter(Boolean).join('\n\n'), 3_800)
}

export async function deliverImApprovalCard(
  clients: ActiveImClients,
  input: { channel: ImBridgeChannelId; dmChatId: string; card: ImRenderedCardPayload }
): Promise<string | null> {
  if (input.channel === 'feishu') {
    const rest = clients.feishuRest
    if (!rest) {
      return null
    }
    let res: { messageId: string }
    try {
      res = await rest.sendInteractiveCard(input.dmChatId, renderFeishuApprovalCard(input.card))
    } catch (err) {
      if (!isFeishuCardFallbackAllowed(err)) {
        throw err
      }
      res = await rest.sendTextMessage(input.dmChatId, formatApprovalCardPlainTextFallback(input.card))
    }
    clients.markOutbound('feishu')
    return res.messageId || null
  }
  if (!clients.telegram) {
    return null
  }
  const rendered = renderTelegramApprovalMessage(input.card)
  const res = await clients.telegram.sendMessage(input.dmChatId, rendered.text, {
    markdown: true,
    buttons: rendered.buttons
  })
  clients.markOutbound('telegram')
  return res.messageId ? String(res.messageId) : null
}

export async function patchImApprovalCard(
  clients: ActiveImClients,
  input: {
    channel: ImBridgeChannelId
    dmChatId: string
    messageId: string
    card: ImRenderedCardPayload
  }
): Promise<void> {
  if (input.channel === 'feishu') {
    const rest = clients.feishuRest
    if (!rest) {
      return
    }
    try {
      await rest.patchInteractiveCard(input.messageId, renderFeishuApprovalCard(input.card))
    } catch (err) {
      if (!isFeishuCardFallbackAllowed(err)) {
        throw err
      }
      // Original message may have fallen back to plain text; deliver concise update notice instead.
      await rest.sendTextMessage(input.dmChatId, formatApprovalCardPlainTextFallback(input.card))
    }
    clients.markOutbound('feishu')
    return
  }
  if (!clients.telegram || !/^\d+$/.test(input.messageId)) {
    return
  }
  const rendered = renderTelegramApprovalMessage(input.card)
  await clients.telegram.editMessageText(
    input.dmChatId,
    Number.parseInt(input.messageId, 10),
    rendered.text,
    { markdown: true, buttons: rendered.buttons }
  )
  clients.markOutbound('telegram')
}
