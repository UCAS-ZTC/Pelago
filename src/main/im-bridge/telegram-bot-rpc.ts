// Telegram official Bot API REST transport (SSRF-guarded, token-redacted, balanced HTML chunking).
import { z } from 'zod'
import {
  resolveTelegramBaseUrl,
  validateRawImSecret
} from '../../shared/im-bridge/im-bridge-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import {
  createGuardedUpstreamFetch,
  type UpstreamFetchFn
} from '../model-fabric/model-fabric-pinned-fetch'
import { readBoundedResponseText, withTotalTimeoutSignal } from './im-bridge-multipart'
import { sanitizeTelegramBotCommands } from './telegram-bot-diagnostics'
import {
  downloadTelegramFile,
  sendTelegramMediaUpload,
  type TelegramMediaContext
} from './telegram-bot-media'
import {
  TelegramApiEnvelopeSchema,
  TelegramApiError,
  TelegramMessageSchema,
  TelegramUserSchema,
  type TelegramBotCommand,
  type TelegramInlineButton,
  type TelegramMessage,
  type TelegramUser
} from './telegram-bot-types'
import {
  assertTelegramCallbackData,
  formatTelegramHtmlChunks,
  splitTelegramText,
  TELEGRAM_MAX_MESSAGE_CHARS
} from './telegram-html-format'

const REST_TIMEOUT_MS = 20_000
const textEncoder = new TextEncoder()

function isTelegramHtmlParseError(err: unknown): boolean {
  return (
    err instanceof TelegramApiError &&
    err.statusCode === 400 &&
    /can't parse entities|unsupported start tag|unexpected end tag|find end of the entity|parse entities/i.test(
      err.message
    )
  )
}

function stripTelegramHtmlTags(html: string): string {
  return html
    .replace(/<\/?(?:b|i|u|s|em|strong|blockquote|tg-spoiler|code|pre|a(?:\s+[^>]*)?)>/gi, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
}

export class TelegramBotRpcTransport {
  private readonly botToken: string
  private readonly encodedToken: string
  private readonly baseUrl: string
  private readonly fetchUpstream: UpstreamFetchFn
  private readonly allowPrivateNetwork: boolean

  constructor(opts: {
    botToken: string
    customBaseUrl?: string
    allowPrivateNetwork?: boolean
    fetchUpstream?: UpstreamFetchFn
  }) {
    this.botToken = validateRawImSecret(opts.botToken, 'telegram')
    this.encodedToken = encodeURIComponent(this.botToken)
    this.baseUrl = resolveTelegramBaseUrl(opts.customBaseUrl)
    this.fetchUpstream = opts.fetchUpstream ?? createGuardedUpstreamFetch()
    this.allowPrivateNetwork = opts.allowPrivateNetwork === true
  }

  redactToken(text: string): string {
    let out = text
    if (this.botToken) {
      out = out.split(this.botToken).join('[REDACTED]')
    }
    if (this.encodedToken && this.encodedToken !== this.botToken) {
      out = out.split(this.encodedToken).join('[REDACTED]')
    }
    return out.replace(/\/bot[^\s/]+/g, '/bot[REDACTED]')
  }

  async callMethod<T>(
    method: string,
    schema: z.ZodType<T>,
    payload?: Record<string, unknown>,
    options?: { signal?: AbortSignal; timeoutMs?: number }
  ): Promise<T> {
    const url = `${this.baseUrl}/bot${this.botToken}/${method}`
    const timeoutMs = options?.timeoutMs ?? REST_TIMEOUT_MS
    const bounded = withTotalTimeoutSignal(options?.signal, timeoutMs)
    let res: Response
    let raw: string
    try {
      res = await this.fetchUpstream({
        url,
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: textEncoder.encode(JSON.stringify(payload ?? {})),
        signal: bounded.signal,
        allowPrivateNetwork: this.allowPrivateNetwork,
        connectTimeoutMs: timeoutMs
      })
      raw = await readBoundedResponseText(res, 1024 * 1024, bounded.signal)
    } catch (err) {
      const msg = this.redactToken(err instanceof Error ? err.message : String(err))
      throw new Error(`Telegram ${method} transport error: ${msg}`)
    } finally {
      bounded.dispose()
    }
    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(raw)
    } catch {
      parsedJson = null
    }
    const env = TelegramApiEnvelopeSchema.safeParse(parsedJson)
    if (!res.ok || !env.success || !env.data.ok) {
      const code = (env.success ? env.data.error_code : undefined) ?? res.status
      const rawDesc =
        (env.success ? env.data.description : undefined) ?? res.statusText ?? 'Unknown'
      const retryAfter = env.success ? env.data.parameters?.retry_after : undefined
      throw new TelegramApiError(
        code,
        `Telegram ${method} failed (${code}): ${this.redactToken(rawDesc)}`,
        retryAfter
      )
    }
    const validated = schema.safeParse(env.data.result)
    if (!validated.success) {
      throw new Error(`Telegram ${method} returned unexpected result shape.`)
    }
    return validated.data
  }

  getMe(signal?: AbortSignal): Promise<TelegramUser> {
    return this.callMethod('getMe', TelegramUserSchema, undefined, { signal })
  }

  async deleteWebhook(dropPendingUpdates = false, signal?: AbortSignal): Promise<void> {
    await this.callMethod(
      'deleteWebhook',
      z.unknown(),
      { drop_pending_updates: dropPendingUpdates },
      { signal }
    )
  }

  async setMyCommands(
    commands: readonly TelegramBotCommand[],
    signal?: AbortSignal
  ): Promise<void> {
    const sanitized = sanitizeTelegramBotCommands(commands)
    if (sanitized.length === 0) {
      return
    }
    await this.callMethod('setMyCommands', z.unknown(), { commands: sanitized }, { signal })
  }

  async sendMessage(
    chatId: string | number,
    text: string,
    options?: {
      markdown?: boolean
      replyToMessageId?: number
      buttons?: readonly (readonly TelegramInlineButton[])[]
      signal?: AbortSignal
    }
  ): Promise<{ messageId: number; messageIds: number[] }> {
    const htmlChunks = formatTelegramHtmlChunks(text, { markdown: options?.markdown })
    if (htmlChunks.length === 0) {
      throw new Error('Telegram message text cannot be empty.')
    }
    const messageIds: number[] = []
    for (let i = 0; i < htmlChunks.length; i += 1) {
      const isLast = i === htmlChunks.length - 1
      const inlineKeyboard =
        isLast && options?.buttons && options.buttons.length > 0
          ? options.buttons.map((row) =>
              row.map((btn) => ({
                text: sliceAtCodeUnitLimit(btn.text, 64),
                callback_data: assertTelegramCallbackData(btn.callback_data)
              }))
            )
          : undefined
      const payload: Record<string, unknown> = {
        chat_id: chatId,
        text: htmlChunks[i]!,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: true },
        ...(i === 0 && options?.replyToMessageId
          ? {
              reply_parameters: {
                message_id: options.replyToMessageId,
                allow_sending_without_reply: true
              }
            }
          : {}),
        ...(inlineKeyboard ? { reply_markup: { inline_keyboard: inlineKeyboard } } : {})
      }
      let sent: TelegramMessage
      try {
        sent = await this.callMethod('sendMessage', TelegramMessageSchema, payload, { signal: options?.signal })
      } catch (err) {
        if (!isTelegramHtmlParseError(err)) { throw err }
        const plainChunks = splitTelegramText(stripTelegramHtmlTags(htmlChunks[i]!), TELEGRAM_MAX_MESSAGE_CHARS)
        const plainText = plainChunks[0] || (htmlChunks.length === 1 ? sliceAtCodeUnitLimit(text.trim(), TELEGRAM_MAX_MESSAGE_CHARS) : '')
        if (!plainText) { continue }
        const plainPayload: Record<string, unknown> = { ...payload, text: plainText }
        delete plainPayload.parse_mode
        sent = await this.callMethod('sendMessage', TelegramMessageSchema, plainPayload, { signal: options?.signal })
      }
      messageIds.push(sent.message_id)
    }
    return { messageId: messageIds.at(-1) ?? 0, messageIds }
  }

  async editMessageText(
    chatId: string | number,
    messageId: number,
    text: string,
    options?: {
      markdown?: boolean
      buttons?: readonly (readonly TelegramInlineButton[])[]
      signal?: AbortSignal
    }
  ): Promise<void> {
    const htmlChunks = formatTelegramHtmlChunks(text, { markdown: options?.markdown, maxHtmlChars: TELEGRAM_MAX_MESSAGE_CHARS - 20 })
    if (htmlChunks.length === 0) { throw new Error('Telegram edited message text cannot be empty.') }
    const html = htmlChunks.length > 1 ? `${htmlChunks[0]!}\n…(truncated)` : htmlChunks[0]!
    const replyMarkup = options?.buttons
      ? {
          inline_keyboard: options.buttons.map((row) =>
            row.map((btn) => ({ text: sliceAtCodeUnitLimit(btn.text, 64), callback_data: assertTelegramCallbackData(btn.callback_data) }))
          )
        }
      : { inline_keyboard: [] }
    const basePayload = {
      chat_id: chatId,
      message_id: messageId,
      link_preview_options: { is_disabled: true },
      reply_markup: replyMarkup
    }
    try {
      await this.callMethod(
        'editMessageText',
        z.unknown(),
        { ...basePayload, text: html, parse_mode: 'HTML' },
        { signal: options?.signal }
      )
    } catch (err) {
      if (err instanceof TelegramApiError && err.statusCode === 400 && /not modified/i.test(err.message)) {
        return
      }
      if (isTelegramHtmlParseError(err)) {
        const plain = sliceAtCodeUnitLimit(stripTelegramHtmlTags(html) || text.trim(), TELEGRAM_MAX_MESSAGE_CHARS)
        await this.callMethod('editMessageText', z.unknown(), { ...basePayload, text: plain }, { signal: options?.signal }).catch((retryErr) => {
          if (retryErr instanceof TelegramApiError && retryErr.statusCode === 400 && /not modified/i.test(retryErr.message)) { return }
          throw retryErr
        })
        return
      }
      throw err
    }
  }

  async answerCallbackQuery(
    callbackQueryId: string,
    text?: string,
    showAlert = false,
    signal?: AbortSignal
  ): Promise<void> {
    await this.callMethod(
      'answerCallbackQuery',
      z.unknown(),
      {
        callback_query_id: callbackQueryId,
        ...(text ? { text: sliceAtCodeUnitLimit(text, 195) } : {}),
        ...(showAlert ? { show_alert: true } : {})
      },
      { signal }
    )
  }

  private mediaCtx(): TelegramMediaContext {
    return {
      baseUrl: this.baseUrl,
      botToken: this.botToken,
      allowPrivateNetwork: this.allowPrivateNetwork,
      fetchUpstream: this.fetchUpstream,
      redactToken: (t) => this.redactToken(t),
      callMethod: (m, s, p, o) => this.callMethod(m, s, p, o)
    }
  }

  downloadFile(input: {
    fileId: string
    maxBytes: number
    signal?: AbortSignal
  }): Promise<{ bytes: Uint8Array; filePath: string; contentType: string | null }> {
    return downloadTelegramFile(this.mediaCtx(), input)
  }

  sendMedia(input: {
    kind: 'photo' | 'document'
    chatId: string | number
    bytes: Uint8Array
    fileName: string
    contentType: string
    caption?: string
    replyToMessageId?: number
    signal?: AbortSignal
  }): Promise<{ messageId: number }> {
    return sendTelegramMediaUpload(this.mediaCtx(), input)
  }
}
