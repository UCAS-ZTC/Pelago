// ASCII-clean CJK secret assignment & key-name detection shared across memory guards, events, and logs.

const VERIFICATION_CODE_LABEL_RE = /^(?:\u9a8c\u8bc1\u7801|\u9a57\u8b49\u78bc)$/

// Simplified and Traditional Chinese secret labels (longest/most-specific first; ASCII \uXXXX escapes for orcad).
const CJK_SECRET_LABEL = String.raw`(?:(?<![A-Za-z0-9_])api[ \t]*(?:\u5bc6\u94a5|\u79d8\u94a5|\u91d1\u9470)|(?:\u8bbf\u95ee|\u8a2a\u554f)(?:\u4ee4\u724c|\u6b0a\u6756)|\u6388\u6743\u7801|\u6388\u6b0a\u78bc|\u9a8c\u8bc1\u7801|\u9a57\u8b49\u78bc|\u5bc6\u7801|\u5bc6\u78bc|\u53e3\u4ee4|\u5bc6\u94a5|\u79d8\u94a5|\u91d1\u9470|\u4ee4\u724c|\u6b0a\u6756)`

// Connector immediately following the label: full/half colon, equals, or Chinese copula verbs.
const CJK_SECRET_CONNECTOR = String.raw`[ \t]*(?:\uff1a|:|=|\u662f|\u4e3a|\u70ba)[ \t]*`

// Captures: (1) label, (2) connector+spaces, (3) optional opening quote, (4) ASCII value run, (5) optional closing quote.
const CJK_SECRET_ASSIGNMENT_RE = new RegExp(
  String.raw`(${CJK_SECRET_LABEL})(${CJK_SECRET_CONNECTOR})(["'\x60\u201c\u300c]?)([\x21-\x7e]+)`,
  'gi'
)

const PLACEHOLDER_VALUE_RE =
  /^(?:\[[^\]]+\]|<[^<>\s]+>|\{\{[^}]+\}\}|\{[A-Za-z0-9_.-]+\}|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?)$/

const MATCHING_CLOSE_QUOTE: Readonly<Record<string, string>> = {
  '"': '"',
  "'": "'",
  '`': '`',
  '\u201c': '\u201d',
  '\u300c': '\u300d'
}

const ENGLISH_SECRET_KEY_RE =
  /(?:^|_)(?:password|passwd|passphrase|passcode|pwd|api_?key|access_?key|account_?key|private_?key|secret_?key|signing_?key|encryption_?key|client_?secret|app_?secret|webhook_?secret|shared_?secret|secret|access_?token|refresh_?token|auth_?token|id_?token|session_?token|bearer_?token|csrf_?token|api_?token|bot_?token|webhook_?token|github_?token|token|authorization|proxy_?authorization|cookie|set_?cookie|credentials?|verification_?code|auth_?code)$/i

const NON_SECRET_KEY_RE =
  /(?:^|_)(?:color_?token|max_?tokens?|token_?count|prompt_?tokens?|completion_?tokens?|output_?tokens?|input_?tokens?|has_?secret|secrets_?removed|password_?length|password_?policy|has_?password)$/i

const CJK_SECRET_KEY_RE = new RegExp(`^(?:${CJK_SECRET_LABEL})$`, 'i')

function splitQuotedAndTrailing(
  openQuote: string,
  rawToken: string
): { value: string; suffix: string } {
  if (openQuote) {
    const closeQuote = MATCHING_CLOSE_QUOTE[openQuote]
    const closeIdx = closeQuote ? rawToken.indexOf(closeQuote) : -1
    if (closeIdx >= 0) {
      return { value: rawToken.slice(0, closeIdx), suffix: rawToken.slice(closeIdx) }
    }
    return { value: rawToken, suffix: '' }
  }
  let end = rawToken.length
  while (end > 0) {
    const ch = rawToken[end - 1]!
    if (ch === ',' || ch === ';' || ch === '.') {
      end -= 1
      continue
    }
    if (ch === ')' && !rawToken.slice(0, end - 1).includes('(')) {
      end -= 1
      continue
    }
    if (ch === ']' && !rawToken.slice(0, end - 1).includes('[')) {
      end -= 1
      continue
    }
    if (ch === '}' && !rawToken.slice(0, end - 1).includes('{')) {
      end -= 1
      continue
    }
    break
  }
  return { value: rawToken.slice(0, end), suffix: rawToken.slice(end) }
}

/** True when `candidate` looks like a real ASCII credential (>=6 chars with >=2 classes, or 4-8 digit OTP). */
export function isCredentialLikeAsciiValue(
  candidate: string,
  isVerificationCode = false
): boolean {
  if (!candidate || /[^\x21-\x7e]/.test(candidate) || PLACEHOLDER_VALUE_RE.test(candidate)) {
    return false
  }
  if (isVerificationCode && /^\d{4,8}$/.test(candidate)) {
    return true
  }
  if (candidate.length < 6) {
    return false
  }
  let classes = 0
  if (/[A-Za-z]/.test(candidate)) {
    classes += 1
  }
  if (/[0-9]/.test(candidate)) {
    classes += 1
  }
  if (/[^A-Za-z0-9]/.test(candidate)) {
    classes += 1
  }
  return classes >= 2
}

/** Replaces credential-like values following Chinese secret labels while leaving prose and placeholders intact. */
export function redactCjkSecretAssignments(value: string, replacement = '[redacted]'): string {
  return value.replace(
    CJK_SECRET_ASSIGNMENT_RE,
    (full, label: string, connector: string, openQuote: string, rawToken: string) => {
      const { value: candidate, suffix } = splitQuotedAndTrailing(openQuote, rawToken)
      const isCode = VERIFICATION_CODE_LABEL_RE.test(label)
      if (!isCredentialLikeAsciiValue(candidate, isCode)) {
        return full
      }
      return `${label}${connector}${openQuote}${replacement}${suffix}`
    }
  )
}

export function containsCjkSecretAssignment(value: string): boolean {
  return redactCjkSecretAssignments(value) !== value
}

/** True when an object key itself names a credential/secret field (English or Chinese). */
export function isSecretObjectKey(key: string): boolean {
  const trimmed = key.trim()
  if (!trimmed) {
    return false
  }
  if (CJK_SECRET_KEY_RE.test(trimmed)) {
    return true
  }
  const normalized = trimmed
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[-\s]+/g, '_')
    .toLowerCase()
  if (NON_SECRET_KEY_RE.test(normalized)) {
    return false
  }
  return ENGLISH_SECRET_KEY_RE.test(normalized)
}
