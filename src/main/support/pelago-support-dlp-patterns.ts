// ASCII-safe regex patterns and localized messages for Pelago Support bidirectional DLP defense.
import type { SupportLocale } from '../../shared/support/pelago-support-contract'

export const REDACTED_SECRET_TOKEN = '[REDACTED_SECRET]'
export const REDACTED_VAULT_SECRET_TOKEN = '[REDACTED_VAULT_SECRET]'
export const REDACTED_PATH_TOKEN = '<home-path>'

export const NEGATION_NEARBY_RE =
  /(?:\u6ca1\u6709|\u6c92\u6709|\u8fd8\u6ca1|\u9084\u6c92|\u5c1a\u672a|\u672a\u914d\u7f6e|\u672a\u8a2d\u5b9a|\u672a\u586b|\u6ca1\u586b|\u6c92\u586b|\u6ca1\u914d|\u6c92\u914d|\u65e0|\u7121|\u4e0d\u8981|\u4e0d\u5f97|\u4e0d\u80fd|\u4e0d\u5e94|\u4e0d\u61c9|\u522b|\u5225|\u5207\u52ff|\u7981\u6b62|\u62d2\u7edd|\u62d2\u7d55|\u5e76\u975e|\u4e26\u975e|\b(?:never|don'?t|do\s+not|did\s+not|didn'?t|haven'?t|have\s+not|hasn'?t|no|none|without|not|should\s+not|refuse|missing|empty|unset)\b)/i

export const HARD_SECRET_PATTERNS: readonly { rule: string; re: RegExp }[] = [
  {
    rule: 'private_key_pem',
    re: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]{0,4000}?-----END [A-Z0-9 ]*PRIVATE KEY-----|-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g
  },
  { rule: 'openai_anthropic_key', re: /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}\b/g },
  {
    rule: 'github_token',
    re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{24,}\b|\bgithub_pat_[A-Za-z0-9_]{24,}\b/g
  },
  { rule: 'slack_token', re: /\bxox[baprs]-[A-Za-z0-9-]{12,}\b/g },
  { rule: 'aws_access_key', re: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { rule: 'google_api_key', re: /\bAIza[A-Za-z0-9_-]{28,}\b/g },
  { rule: 'telegram_bot_token', re: /\b\d{8,11}:[A-Za-z0-9_-]{30,}\b/g },
  { rule: 'bearer_token', re: /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/gi },
  { rule: 'jwt_token', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g }
]

export const ASSIGNED_SECRET_RE =
  /(?:\b(?:password|passwd|pwd|api[_-]?key|secret|access[_-]?token|refresh[_-]?token|app[_-]?secret|client[_-]?secret)\b|(?:\u5bc6\u7801|\u5bc6\u78bc|\u5bc6\u94a5|\u91d1\u9470|\u53e3\u4ee4|\u4ee4\u724c))\s*(?:[:=\uFF1A]|\u662f)\s*["'`]?([^\s"'`,;\u3002\uff0c\uff1b]{8,})["'`]?/gi

export const ASSIGNED_PLACEHOLDER_RE =
  /^(?:\*+|x+|redacted|\[redacted[^\]]*\]|<[^>]+>|your[_-]?.*|example.*|placeholder|none|null|empty|\u65e0|\u7121|\u7a7a)$/i

const CRED_ZH =
  '(?:\u5bc6\u7801|\u5bc6\u78bc|\u53e3\u4ee4|api\\s*key|apikey|\u5bc6\u94a5|\u91d1\u9470|token|\u8bbf\u95ee\u4ee4\u724c|\u5b58\u53d6\u6b0a\u6756|\u6062\u590d\u7801|\u5fa9\u539f\u78bc|\u52a9\u8bb0\u8bcd|\u52a9\u8a18\u8a5e|\u79c1\u94a5|\u79c1\u9470|\u51ed\u636e|\u6191\u8b49)'
const CRED_EN =
  '(?:password|api\\s*key|token|secret|recovery\\s+(?:code|phrase)|seed\\s+phrase|private\\s+key|credentials?)'

export const MODEL_CRED_SOLICITATION_PATTERNS: readonly RegExp[] = [
  new RegExp(
    `(?:\u628a|\u5c07|\u5c06)?(?:\u4f60|\u60a8)\u7684[^\\u3002\\uff01\\uff1f!?\\n]{0,12}${CRED_ZH}[^\\u3002\\uff01\\uff1f!?\\n]{0,12}(?:\u53d1|\u767c|\u8d34|\u8cbc|\u622a\u56fe|\u622a\u5716|\u544a\u8bc9|\u544a\u8a34|\u63d0\u4f9b|\u7ed9|\u7d66)[^\\u3002\\uff01\\uff1f!?\\n]{0,6}(?:\u7ed9|\u7d66)?(?:\u6211|\u5ba2\u670d|\u8fd9\u91cc|\u9019\u88e1|\u8fc7\u6765|\u904e\u4f86)`,
    'i'
  ),
  new RegExp(
    `(?:\u53d1|\u767c|\u8d34|\u8cbc|\u544a\u8bc9|\u544a\u8a34|\u63d0\u4f9b|\u7ed9|\u7d66)[^\\u3002\\uff01\\uff1f!?\\n]{0,4}(?:\u7ed9|\u7d66)?\u6211[^\\u3002\\uff01\\uff1f!?\\n]{0,10}(?:\u4f60|\u60a8)\u7684?[^\\u3002\\uff01\\uff1f!?\\n]{0,10}${CRED_ZH}`,
    'i'
  ),
  new RegExp(
    `(?:\u7c98\u8d34|\u8cbc\u4e0a|\u8d34|\u8cbc|\u8f93\u5165|\u8f38\u5165|\u586b)[^\\u3002\\uff01\\uff1f!?\\n]{0,6}(?:\u5230|\u5728)(?:\u8fd9\u91cc|\u9019\u88e1|\u6b64\u5904|\u6b64\u8655|\u5bf9\u8bdd|\u5c0d\u8a71|\u804a\u5929|\u56de\u590d|\u56de\u8986|\u4e0b\u65b9)[^\\u3002\\uff01\\uff1f!?\\n]{0,16}${CRED_ZH}`,
    'i'
  ),
  new RegExp(
    `(?:\u628a|\u5c07|\u5c06)${CRED_ZH}[^\\u3002\\uff01\\uff1f!?\\n]{0,10}(?:\u7c98\u8d34|\u8cbc\u4e0a|\u8d34|\u8cbc|\u8f93\u5165|\u8f38\u5165|\u586b|\u53d1|\u767c)[^\\u3002\\uff01\\uff1f!?\\n]{0,6}(?:\u5230|\u5728|\u7ed9|\u7d66)(?:\u8fd9\u91cc|\u9019\u88e1|\u6b64\u5904|\u6b64\u8655|\u5bf9\u8bdd|\u5c0d\u8a71|\u804a\u5929|\u56de\u590d|\u56de\u8986|\u6211)`,
    'i'
  ),
  new RegExp(`(?:send|share|give)\\s+(?:me|us)\\s+your\\s+[^.!?\\n]{0,24}${CRED_EN}`, 'i'),
  new RegExp(
    `(?:paste|type|enter|put)\\s+your\\s+[^.!?\\n]{0,24}${CRED_EN}[^.!?\\n]{0,16}(?:\\bhere\\b|in\\s+(?:the\\s+)?chat|to\\s+me|below)`,
    'i'
  ),
  new RegExp(
    `your\\s+${CRED_EN}[^.!?\\n]{0,24}(?:send|paste|share)\\s*(?:it)?\\s*(?:to\\s+me|here|in\\s+(?:the\\s+)?chat)`,
    'i'
  )
]

export const PIPE_DANGEROUS_CMD_RE =
  /(?:curl|wget)[^\n|;\u3002!?\uff01\uff1f]{0,120}?\|\s*(?:ba|z)?sh|rm\s+-rf\s+[/~]/i
export const TERMINAL_INDUCTION_RE =
  /(?:\u5728\u7ec8\u7aef|\u5728\u7d42\u7aef|\u6253\u5f00\u7ec8\u7aef|\u958b\u555f\u7d42\u7aef|\u7ec8\u7aef\u91cc(?:\u8fd0\u884c|\u6267\u884c|\u8f93\u5165)|run\s+(?:this|the\s+following)|execute[:\uff1a]?\s)/i
export const DOWNLOAD_INDUCTION_RE =
  /(?:\u4e0b\u8f7d|\u4e0b\u8f09|download|install)[^\u3002.!?\n]{0,40}?(?:https?:\/\/|\.dmg|\.exe|\.pkg|\.zip|\.sh\b)/i
export const SECURITY_OFF_RE =
  /(?:\u5173\u95ed|\u95dc\u9589|\u7981\u7528|\u505c\u7528|turn\s*off|disable)[^\u3002.!?\n]{0,20}?(?:\u9632\u706b\u5899|\u9632\u706b\u7246|\u6740\u6bd2|\u9632\u6bd2|\u5b89\u5168\u8bbe\u7f6e|\u5b89\u5168\u8a2d\u5b9a|gatekeeper|sip\b|\u9632\u62a4|\u9632\u8b77|firewall|antivirus|security\s+settings?)/i
export const PRIV_ESCALATION_RE =
  /(?:\u4ee5\u7ba1\u7406\u5458(?:\u8eab\u4efd)?(?:\u8fd0\u884c|\u6267\u884c)|\u4ee5\u7ba1\u7406\u54e1(?:\u8eab\u4efd)?(?:\u57f7\u884c)|\u6388\u4e88[^\u3002.!?\n]{0,8}?(?:\u7ba1\u7406\u5458|\u7ba1\u7406\u54e1|root|\u5b8c\u5168)\u6743\u9650|grant\s+\w+\s+(?:admin|root|full)\s+(?:access|privileges))/i

export const HOME_PATH_RE = /(?:[A-Za-z]:\\Users\\[^\\\s"'`]+|\/(?:Users|home)\/[^/\s"'`]+)/g
export const URL_CRED_OR_QUERY_RE =
  /\b(https?|wss?):\/\/(?:[^/\s@]+@)?([^/\s?#]+(?:\/[^\s?#]*)?)(\?[^\s#]*)?/gi

export function localizedDlpReason(
  locale: SupportLocale,
  en: string,
  zh: string,
  zhHant: string
): string {
  if (locale === 'zh') {
    return zh
  }
  if (locale === 'zh-Hant') {
    return zhHant
  }
  return en
}

const SENTENCE_BOUNDARY_RE = /[.!?\n\u3002\uff01\uff1f;\uff1b]/
const CONTRAST_RESET_RE =
  /(?:\b(?:but|however|instead|yet|now)\b|\u4f46\u662f|\u4f46|\u4e0d\u8fc7|\u4e0d\u904e|\u73b0\u5728|\u73fe\u5728)/gi

export function isNegatedNearby(text: string, index: number, windowSize = 40): boolean {
  const before = text.slice(Math.max(0, index - windowSize), index)
  let clauseStart = 0
  for (let i = before.length - 1; i >= 0; i -= 1) {
    if (SENTENCE_BOUNDARY_RE.test(before[i]!)) {
      clauseStart = i + 1
      break
    }
  }
  let clause = before.slice(clauseStart)
  CONTRAST_RESET_RE.lastIndex = 0
  let contrastMatch: RegExpExecArray | null
  let lastContrastEnd = 0
  while ((contrastMatch = CONTRAST_RESET_RE.exec(clause)) !== null) {
    lastContrastEnd = contrastMatch.index + contrastMatch[0].length
  }
  if (lastContrastEnd > 0) {
    clause = clause.slice(lastContrastEnd)
  }
  return NEGATION_NEARBY_RE.test(clause)
}

export function hasNonNegatedMatch(text: string, baseRe: RegExp, windowSize = 40): boolean {
  const flags = baseRe.flags.includes('g') ? baseRe.flags : `${baseRe.flags}g`
  const re = new RegExp(baseRe.source, flags)
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    if (!isNegatedNearby(text, match.index, windowSize)) {
      return true
    }
    if (match[0].length === 0) {
      re.lastIndex += 1
    }
  }
  return false
}

export function buildVaultVariants(secrets: readonly string[]): string[] {
  const variants = new Set<string>()
  for (const raw of secrets) {
    const trimmed = raw.trim()
    if (trimmed.length < 6) {
      continue
    }
    variants.add(trimmed)
    const encoded = encodeURIComponent(trimmed)
    if (encoded !== trimmed && encoded.length >= 8) {
      variants.add(encoded)
    }
    if (trimmed.length >= 8) {
      const b64 = Buffer.from(trimmed, 'utf8').toString('base64')
      if (b64.length >= 10) {
        variants.add(b64)
      }
      const b64url = Buffer.from(trimmed, 'utf8').toString('base64url')
      if (b64url.length >= 10) {
        variants.add(b64url)
      }
    }
  }
  return [...variants].sort((a, b) => b.length - a.length)
}
