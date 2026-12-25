// Protected technical-span masker for Pelago user-text sanitization.
// Never uses regex lookbehind so mobile-web entry bundles stay iOS 15.1-safe.

const TYPO_ORCA_YAML_RE = /\bOrca\.yaml\b/g
const URL_SPAN_RE = /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s`'")\]<>]+/g

// Quoted paths (may include spaces, e.g. "C:\Program Files\Magpie\magpie.exe", '/Users/Alice/My Orca Repo/file.ts').
const DOUBLE_QUOTED_PATH_RE = /"((?:~[/\\]|%[A-Za-z0-9_]+%[/\\]|[A-Za-z]:[/\\]|\/)[^"\r\n]+)"/g
const SINGLE_QUOTED_PATH_RE = /'((?:~[/\\]|%[A-Za-z0-9_]+%[/\\]|[A-Za-z]:[/\\]|\/)[^'\r\n]+)'/g
const BACKTICK_QUOTED_PATH_RE = /`((?:~[/\\]|%[A-Za-z0-9_]+%[/\\]|[A-Za-z]:[/\\]|\/)[^`\r\n]+)`/g

// Unquoted paths supporting spaces within directory segments (non-space right before separator prevents cross-path merges).
const TILDE_PATH_RE =
  /~(?:\/(?:[^\s\\/:*?"<>|%~`'()[\];,]+(?: [^\s\\/:*?"<>|%~`'()[\];,]+){0,3}\/)*[^\s`'",;()[\]<>/]+|\\(?:[^\s\\/:*?"<>|%~`'()[\];,]+(?: [^\s\\/:*?"<>|%~`'()[\];,]+){0,3}\\)*[^\s`'",;()[\]<>\\]+)/g
const WIN_ENV_PATH_RE =
  /%[A-Za-z0-9_]+%(?:\\(?:[^\s\\/:*?"<>|%~`'()[\];,]+(?: [^\s\\/:*?"<>|%~`'()[\];,]+){0,3}\\)*[^\s`'",;()[\]<>\\]+|\/(?:[^\s\\/:*?"<>|%~`'()[\];,]+(?: [^\s\\/:*?"<>|%~`'()[\];,]+){0,3}\/)*[^\s`'",;()[\]<>/]+)/g
const WIN_DRIVE_PATH_RE =
  /\b[A-Za-z]:(?:\\(?:[^\s\\/:*?"<>|%~`'()[\];,]+(?: [^\s\\/:*?"<>|%~`'()[\];,]+){0,3}\\)*[^\s`'",;()[\]<>\\]+|\/(?:[^\s\\/:*?"<>|%~`'()[\];,]+(?: [^\s\\/:*?"<>|%~`'()[\];,]+){0,3}\/)*[^\s`'",;()[\]<>/]+)/g
const POSIX_PATH_RE =
  /(^|[\s`'"([,=:])(\/(?:[^\s\\/:*?"<>|%~`'()[\];,]+(?: [^\s\\/:*?"<>|%~`'()[\];,]+){0,3}\/)*[^\s`'",;()[\]<>/]+)/g
const RELATIVE_MULTI_SEG_PATH_RE =
  /(^|[\s`'"([,=:])([A-Za-z0-9._-]+(?:\/[^\s\\/:*?"<>|%~`'()[\];,]+(?: [^\s\\/:*?"<>|%~`'()[\];,]+){0,3})+\/[^\s`'",;()[\]<>/]+)/g
const PATH_PROTECTED_TOKEN_RE = /[Oo]rca|[Mm]agpie|Model Fabric/

const REVERSE_DNS_ORCA_RE = /\bcom\.stablyai\.orca(?:\.[A-Za-z0-9_-]+)*/gi
const ORCA_ENV_VAR_RE = /\bORCA_[A-Z0-9_]+\b/g
const MAGPIE_MODEL_ID_RE = /\b[Mm]agpie\/[^\s`'",;()[\]<>]+/g
const AT_ORCA_SPAN_RE = /(^|[^A-Za-z0-9_])(@(?:Orca\b|orca(?:\/[A-Za-z0-9._-]+)?\b))/g
const BINARY_FILE_RE = /\b(?:Orcas?|Magpie)\.(?:exe|app|cmd|log|json|db|dmg)\b/g
const ORCA_DOTTED_IDENT_RE = /\borca\.[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*/g
const ORCA_SLASH_IDENT_RE = /\borca\/[A-Za-z0-9._*-]+(?:\/[A-Za-z0-9._*-]+)*/g
const ORCA_HYPHEN_IDENT_RE = /\borca-[A-Za-z0-9_.-]+/g
const ORCAD_IDENT_RE = /\borcad\b/g
const DOT_ORCA_IDENT_RE =
  /(^|[^A-Za-z0-9_])(\.orca(?:[/\\][^\s`'",;()[\]<>]*|-[A-Za-z0-9_.-]+)?(?![A-Za-z0-9_]))/g

function pickMaskSentinel(text: string): { open: string; close: string } {
  let tag = 'PGB'
  while (text.includes(`\uE000${tag}_`) || text.includes(`_${tag}\uE001`)) {
    tag = `${tag}X`
  }
  return { open: `\uE000${tag}_`, close: `_${tag}\uE001` }
}

function shouldMaskQuotedPath(inner: string): boolean {
  if (!PATH_PROTECTED_TOKEN_RE.test(inner)) {
    return false
  }
  if (!inner.startsWith('/')) {
    return true
  }
  // Guard against quoted slash prose like "/help or Orca": require a multi-segment POSIX path.
  return inner.includes('/', 1)
}

export function maskProtectedTechnicalSpans(text: string): {
  masked: string
  spans: string[]
  open: string
  close: string
} {
  const { open, close } = pickMaskSentinel(text)
  const spans: string[] = []
  const mask = (token: string): string => {
    const idx = spans.length
    spans.push(token)
    return `${open}${idx}${close}`
  }
  const maskFull = (match: string): string => mask(match)
  const maskGroup2 = (_full: string, prefix: string, token: string): string =>
    `${prefix}${mask(token)}`
  const maskQuoted = (quote: string) => (full: string, inner: string): string =>
    shouldMaskQuotedPath(inner) ? `${quote}${mask(inner)}${quote}` : full

  let working = text
  if (working.includes('://')) {
    working = working.replace(URL_SPAN_RE, maskFull)
  }
  if (working.includes('"')) {
    working = working.replace(DOUBLE_QUOTED_PATH_RE, maskQuoted('"'))
  }
  if (working.includes("'")) {
    working = working.replace(SINGLE_QUOTED_PATH_RE, maskQuoted("'"))
  }
  if (working.includes('`')) {
    working = working.replace(BACKTICK_QUOTED_PATH_RE, maskQuoted('`'))
  }
  if (working.includes('~')) {
    working = working.replace(TILDE_PATH_RE, maskFull)
  }
  if (working.includes('%')) {
    working = working.replace(WIN_ENV_PATH_RE, maskFull)
  }
  if (working.includes(':')) {
    working = working.replace(WIN_DRIVE_PATH_RE, maskFull)
  }
  if (working.includes('/')) {
    working = working
      .replace(POSIX_PATH_RE, (full, prefix: string, pathToken: string) =>
        PATH_PROTECTED_TOKEN_RE.test(pathToken) ? `${prefix}${mask(pathToken)}` : full
      )
      .replace(RELATIVE_MULTI_SEG_PATH_RE, (full, prefix: string, pathToken: string) =>
        PATH_PROTECTED_TOKEN_RE.test(pathToken) ? `${prefix}${mask(pathToken)}` : full
      )
  }
  if (working.includes('Orca.yaml')) {
    working = working.replace(TYPO_ORCA_YAML_RE, 'orca.yaml')
  }
  working = working
    .replace(REVERSE_DNS_ORCA_RE, maskFull)
    .replace(ORCA_ENV_VAR_RE, maskFull)
    .replace(MAGPIE_MODEL_ID_RE, maskFull)
    .replace(AT_ORCA_SPAN_RE, maskGroup2)
    .replace(BINARY_FILE_RE, maskFull)
    .replace(ORCA_DOTTED_IDENT_RE, maskFull)
    .replace(ORCA_SLASH_IDENT_RE, maskFull)
    .replace(ORCA_HYPHEN_IDENT_RE, maskFull)
    .replace(ORCAD_IDENT_RE, maskFull)
    .replace(DOT_ORCA_IDENT_RE, maskGroup2)
  return { masked: working, spans, open, close }
}

export function restoreMaskedSpans(
  text: string,
  spans: readonly string[],
  open: string,
  close: string
): string {
  if (spans.length === 0) {
    return text
  }
  let out = ''
  let cursor = 0
  while (cursor < text.length) {
    const start = text.indexOf(open, cursor)
    if (start === -1) {
      out += text.slice(cursor)
      break
    }
    const end = text.indexOf(close, start + open.length)
    if (end === -1) {
      out += text.slice(cursor)
      break
    }
    const idx = Number(text.slice(start + open.length, end))
    out += text.slice(cursor, start)
    out += spans[idx] ?? text.slice(start, end + close.length)
    cursor = end + close.length
  }
  return out
}
