// Structured Feishu/Lark API error classifier, missing-scope extractor & card fallback policy.
import type { FeishuDomain } from '../../shared/im-bridge/im-bridge-schemas'
import { parseJsonRecord, toJsonRecord } from './feishu-ws-frame-reassembler'
export { probeFeishuBridgeDiagnostics } from './feishu-bridge-probe'

export const FEISHU_REQUIRED_SCOPES = [
  'im:message',
  'im:message.p2p_msg:readonly',
  'im:message:send_as_bot',
  'im:resource'
] as const

export type FeishuApiErrorCategory =
  | 'auth'
  | 'missing_scope'
  | 'bot_unavailable'
  | 'rate_limit'
  | 'card_format'
  | 'server_error'
  | 'unknown'

const AUTH_ERROR_CODES = new Set([10003, 10014, 20001, 99991661, 99991663, 99991664, 99991668, 1000040343])
const SCOPE_ERROR_CODES = new Set([99991672, 99991679])
const BOT_UNAVAILABLE_CODES = new Set([230002, 230013, 230027])
const CARD_FORMAT_CODES = new Set([200340, 200341, 230001, 230099])
const REPLY_PARENT_UNAVAILABLE_CODES = new Set([230011, 231003])
const SCOPE_TOKEN_RE = /\b(?:im|cardkit|contact|drive|bitable|docx):[a-z0-9_.:-]{2,64}\b/gi
const STRICT_SCOPE_SUBJECT_RE = /^(?:im|cardkit|contact|drive|bitable|docx):[a-z0-9_.:-]{2,64}$/i
const FEISHU_CONSOLE_URL_RE = /https:\/\/open\.(?:feishu\.cn|larksuite\.com)\/[^\s"'<>)}\]]+/gi
const SAFE_APP_ID_RE = /^[A-Za-z0-9_-]{4,128}$/

export class FeishuApiError extends Error {
  readonly httpStatus: number
  readonly apiCode?: number
  readonly category: FeishuApiErrorCategory
  readonly missingScopes: readonly string[]
  readonly permissionUrl?: string
  readonly retryAfterSec?: number

  constructor(opts: {
    message: string
    httpStatus: number
    apiCode?: number
    category: FeishuApiErrorCategory
    missingScopes?: readonly string[]
    permissionUrl?: string
    retryAfterSec?: number
  }) {
    super(opts.message)
    this.name = 'FeishuApiError'
    this.httpStatus = opts.httpStatus
    this.apiCode = opts.apiCode
    this.category = opts.category
    this.missingScopes = opts.missingScopes ?? []
    this.permissionUrl = opts.permissionUrl
    this.retryAfterSec = opts.retryAfterSec
  }

  isFatalConfigError(): boolean {
    return (
      this.category === 'auth' ||
      this.category === 'missing_scope' ||
      this.category === 'bot_unavailable'
    )
  }
}

export function buildFeishuConsoleAuthUrl(domain: FeishuDomain, appId?: string): string {
  const host = domain === 'lark' ? 'open.larksuite.com' : 'open.feishu.cn'
  const cleanId = appId?.trim() ?? ''
  return SAFE_APP_ID_RE.test(cleanId)
    ? `https://${host}/app/${encodeURIComponent(cleanId)}/auth`
    : `https://${host}/app`
}

function extractSafeConsoleUrl(raw?: string): string | undefined {
  if (!raw) {
    return undefined
  }
  const matches = raw.match(FEISHU_CONSOLE_URL_RE)
  if (!matches) {
    return undefined
  }
  for (const candidate of matches) {
    try {
      const u = new URL(candidate)
      if (
        u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        (u.hostname === 'open.feishu.cn' || u.hostname === 'open.larksuite.com')
      ) {
        u.search = ''
        u.hash = ''
        return u.toString()
      }
    } catch {
      // Ignore malformed candidate.
    }
  }
  return undefined
}

export function extractFeishuMissingScopes(rawBody?: string, msg?: string): string[] {
  const scopes = new Set<string>()
  const parsed = rawBody ? parseJsonRecord(rawBody) : null
  const errObj = toJsonRecord(parsed?.error)
  const violations = errObj?.permission_violations
  if (Array.isArray(violations)) {
    for (const item of violations) {
      const rec = toJsonRecord(item)
      const subject = typeof rec?.subject === 'string' ? rec.subject.trim() : ''
      if (STRICT_SCOPE_SUBJECT_RE.test(subject)) {
        scopes.add(subject.toLowerCase())
      }
    }
  }
  for (const text of [msg, rawBody]) {
    if (!text) {
      continue
    }
    for (const m of text.matchAll(SCOPE_TOKEN_RE)) {
      scopes.add(m[0].toLowerCase())
    }
  }
  return Array.from(scopes)
}

export function classifyFeishuApiError(args: {
  httpStatus: number
  apiCode?: number
  msg?: string
  rawBody?: string
  retryAfterSec?: number
  fallbackMessage: string
}): FeishuApiError {
  const missingScopes = extractFeishuMissingScopes(args.rawBody, args.msg)
  const permissionUrl =
    extractSafeConsoleUrl(args.rawBody) ?? extractSafeConsoleUrl(args.msg)
  const msgLower = (args.msg ?? '').toLowerCase()
  let category: FeishuApiErrorCategory = 'unknown'
  if (args.httpStatus === 429 || args.apiCode === 99991400) {
    category = 'rate_limit'
  } else if (
    args.httpStatus === 401 ||
    (args.apiCode !== undefined && AUTH_ERROR_CODES.has(args.apiCode)) ||
    /invalid.*app_secret|invalid.*app_id|app secret|tenant_access_token/.test(msgLower)
  ) {
    category = 'auth'
  } else if (args.apiCode !== undefined && CARD_FORMAT_CODES.has(args.apiCode)) {
    category = 'card_format'
  } else if (
    args.httpStatus === 403 ||
    (args.apiCode !== undefined && SCOPE_ERROR_CODES.has(args.apiCode)) ||
    missingScopes.length > 0 ||
    /no permission|access denied|insufficient.*scope|missing.*scope/.test(msgLower)
  ) {
    category = 'missing_scope'
  } else if (
    (args.apiCode !== undefined && BOT_UNAVAILABLE_CODES.has(args.apiCode)) ||
    /bot.*not in|bot.*disabled|not available/.test(msgLower)
  ) {
    category = 'bot_unavailable'
  } else if (args.httpStatus >= 500) {
    category = 'server_error'
  } else if (/card|interactive|template|schema/.test(msgLower)) {
    category = 'card_format'
  }
  const scopeSuffix =
    category === 'missing_scope' && missingScopes.length > 0
      ? ` [Missing scopes: ${missingScopes.join(', ')}]`
      : ''
  return new FeishuApiError({
    message: `${args.fallbackMessage}${scopeSuffix}`,
    httpStatus: args.httpStatus,
    apiCode: args.apiCode,
    category,
    missingScopes,
    permissionUrl,
    retryAfterSec: args.retryAfterSec
  })
}

const FEISHU_CARD_FALLBACK_CODES = new Set([200340, 200341, 230001, 230099])

export function isFeishuCardFallbackAllowed(err: unknown): boolean {
  if (err instanceof FeishuApiError) {
    if (
      err.category === 'auth' ||
      err.category === 'missing_scope' ||
      err.category === 'bot_unavailable' ||
      err.category === 'rate_limit' ||
      err.category === 'server_error'
    ) {
      return false
    }
    return (
      err.category === 'card_format' ||
      (err.apiCode !== undefined && FEISHU_CARD_FALLBACK_CODES.has(err.apiCode))
    )
  }
  if (err instanceof Error) {
    if (/aborted|timed out|ECONN|ENOTFOUND|ETIMEDOUT|fetch failed|blocked/i.test(err.message)) {
      return false
    }
    return /card|interactive|schema|template|invalid.*content|230099|200340|200341/i.test(err.message)
  }
  return false
}

export function isFeishuReplyFallbackAllowed(err: unknown): boolean {
  if (err instanceof FeishuApiError) {
    return (
      err.category === 'card_format' ||
      (err.apiCode !== undefined && REPLY_PARENT_UNAVAILABLE_CODES.has(err.apiCode))
    )
  }
  if (err instanceof Error) {
    if (/aborted|timed out|ECONN|ENOTFOUND|ETIMEDOUT|fetch failed|blocked/i.test(err.message)) {
      return false
    }
    return /reply|parent|withdrawn|not found|card|230011|231003/i.test(err.message)
  }
  return false
}
