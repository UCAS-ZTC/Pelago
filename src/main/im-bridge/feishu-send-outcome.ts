// Feishu/Lark send outcome classification: LarkApiRejectedError (do not retry) vs delivery='unknown' (no blind double-send).
import { FeishuApiError } from './feishu-api-diagnostics'

/**
 * Feishu/Lark explicitly answered and permanently rejected the request (non-zero API code or 4xx).
 * Nothing was delivered; callers MUST NOT retry this payload blindly.
 */
export class LarkApiRejectedError extends FeishuApiError {
  readonly permanent = true

  constructor(opts: {
    message: string
    httpStatus: number
    apiCode?: number
    category?: FeishuApiError['category']
    missingScopes?: readonly string[]
    permissionUrl?: string
  }) {
    super({
      message: opts.message,
      httpStatus: opts.httpStatus,
      apiCode: opts.apiCode,
      category: opts.category ?? 'unknown',
      missingScopes: opts.missingScopes,
      permissionUrl: opts.permissionUrl
    })
    this.name = 'LarkApiRejectedError'
  }
}

export type FeishuSendDeliveryStatus = 'sent' | 'failed' | 'unknown'

/**
 * Structured send outcome:
 * - `sent`: confirmed delivered with `messageId` (and optional `threadId` for topic replies).
 * - `failed`: permanently rejected by Feishu/Lark (`LarkApiRejectedError`) — nothing was delivered.
 * - `unknown`: transport timeout / connection reset / unreadable body — message MAY have been delivered,
 *   so callers MUST NOT blindly double-send!
 */
export type FeishuSendOutcome = {
  messageId: string | null
  delivery: FeishuSendDeliveryStatus
  threadId?: string
  error?: string
  rejected?: boolean
}

const AMBIGUOUS_TIMEOUT_RE =
  /aborted|timed out|timeout|ETIMEDOUT|ECONNRESET|EPIPE|socket hang up|headers timeout|body timeout|unexpected end of json|unreadable/i

export function isLarkPermanentRejection(err: unknown): boolean {
  if (err instanceof LarkApiRejectedError) {
    return true
  }
  if (err instanceof FeishuApiError) {
    if (err.category === 'rate_limit' || err.category === 'server_error') {
      return false
    }
    return (
      err.isFatalConfigError() ||
      err.category === 'card_format' ||
      (err.httpStatus >= 400 && err.httpStatus < 500 && err.httpStatus !== 408 && err.httpStatus !== 429) ||
      (typeof err.apiCode === 'number' && err.apiCode !== 0)
    )
  }
  return false
}

export function isAmbiguousDeliveryTimeout(err: unknown): boolean {
  if (isLarkPermanentRejection(err)) {
    return false
  }
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'TimeoutError') {
      return true
    }
    if (AMBIGUOUS_TIMEOUT_RE.test(err.message)) {
      return true
    }
  }
  return false
}

/**
 * Executes a Feishu/Lark send operation and returns an explicit `FeishuSendOutcome`.
 * Never retries permanent rejections (`LarkApiRejectedError`) and never blindly double-sends
 * when delivery state is `unknown` (timeout / dropped connection).
 */
export function throwClassifiedFeishuApiError(args: {
  httpStatus: number
  apiCode?: number
  msg?: string
  rawBody?: string
  fallbackMessage: string
  classify: (input: {
    httpStatus: number
    apiCode?: number
    msg?: string
    rawBody?: string
    fallbackMessage: string
  }) => FeishuApiError
}): never {
  const classified = args.classify(args)
  if (isLarkPermanentRejection(classified)) {
    throw new LarkApiRejectedError({
      message: classified.message,
      httpStatus: classified.httpStatus,
      apiCode: classified.apiCode,
      category: classified.category,
      missingScopes: classified.missingScopes,
      permissionUrl: classified.permissionUrl
    })
  }
  throw classified
}

export async function executeFeishuSendWithOutcome(
  sendFn: () => Promise<{ messageId: string; threadId?: string }>
): Promise<FeishuSendOutcome> {
  try {
    const res = await sendFn()
    if (!res.messageId) {
      return {
        messageId: null,
        delivery: 'unknown',
        ...(res.threadId ? { threadId: res.threadId } : {}),
        error: 'Feishu returned empty message_id; delivery status unknown.'
      }
    }
    return {
      messageId: res.messageId,
      delivery: 'sent',
      ...(res.threadId ? { threadId: res.threadId } : {})
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (isLarkPermanentRejection(err)) {
      return {
        messageId: null,
        delivery: 'failed',
        rejected: true,
        error: message
      }
    }
    if (isAmbiguousDeliveryTimeout(err)) {
      return {
        messageId: null,
        delivery: 'unknown',
        error: message
      }
    }
    return {
      messageId: null,
      delivery: 'unknown',
      error: message
    }
  }
}
