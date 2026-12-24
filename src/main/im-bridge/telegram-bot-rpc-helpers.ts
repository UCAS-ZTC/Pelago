// Envelope decoding, HTML error detection, and inline-keyboard helpers for TelegramBotRpcTransport.
import type { z } from 'zod'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import {
  TelegramApiEnvelopeSchema,
  TelegramApiError,
  type TelegramInlineButton
} from './telegram-bot-types'
import { assertTelegramCallbackData } from './telegram-html-format'

export function isTelegramHtmlParseError(err: unknown): boolean {
  return (
    err instanceof TelegramApiError &&
    err.statusCode === 400 &&
    /can't parse entities|unsupported start tag|unexpected end tag|find end of the entity|parse entities/i.test(
      err.message
    )
  )
}

export function isTelegramNotModifiedError(err: unknown): boolean {
  return err instanceof TelegramApiError && err.statusCode === 400 && /not modified/i.test(err.message)
}

export function stripTelegramHtmlTags(html: string): string {
  return html
    .replace(/<\/?(?:b|i|u|s|em|strong|blockquote|tg-spoiler|code|pre|a(?:\s+[^>]*)?)>/gi, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
}

export function buildTelegramInlineKeyboard(
  buttons: readonly (readonly TelegramInlineButton[])[]
): { text: string; callback_data: string }[][] {
  return buttons.map((row) =>
    row.map((btn) => ({
      text: sliceAtCodeUnitLimit(btn.text, 64),
      callback_data: assertTelegramCallbackData(btn.callback_data)
    }))
  )
}

export function parseTelegramMethodResponse<T>(
  method: string,
  schema: z.ZodType<T>,
  res: Response,
  raw: string,
  redactToken: (text: string) => string
): T {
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
      `Telegram ${method} failed (${code}): ${redactToken(rawDesc)}`,
      retryAfter
    )
  }
  const validated = schema.safeParse(env.data.result)
  if (!validated.success) {
    throw new Error(`Telegram ${method} returned unexpected result shape.`)
  }
  return validated.data
}
