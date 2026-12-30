// Strict GET-only allowlist validator for `gh api <relative-rest-path>` under owner web-access policy.
import { canReachGitHubByWebPolicy, type GhReadAccessScope } from './pelago-direct-gh-read'
import { containsOutboundSecret } from './pelago-direct-web-url-guard'

type GhApiToken = { text: string; quote: "'" | '"' | null }

const FORBIDDEN_UNIVERSAL_RE =
  /[\p{Cc}\u00a0\u200b-\u200f\u2018-\u201f\u2028\u2029\u202a-\u202e\u2032\u2033\u2060-\u206f\ufeff`]/u
const FORBIDDEN_UNQUOTED_RE =
  /[;|&$`><(){}[\]~*?#\\!^%\u1680\u2000-\u200a\u2013-\u2015\u202f\u205f\u3000]/
const TRAILING_STDERR_RE = /[ \t]+2>(?:&1|\/dev\/null|\$null)$/i
const CMD_ENV_VAR_RE = /%[A-Za-z0-9_]+%/
const RELATIVE_REST_PATH_RE =
  /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*(?:\?[A-Za-z0-9._~=&%-]+)?$/
const FORBIDDEN_JQ_RE = /@sh\b|\benv\b|\$ENV\b|\\|\r|\n|`|\$\(|\$\{/i

function tokenizeGhApi(raw: string): GhApiToken[] | null {
  if (!raw || raw.length > 4_096 || FORBIDDEN_UNIVERSAL_RE.test(raw)) {
    return null
  }
  if (raw.includes('$(') || raw.includes('${')) {
    return null
  }
  const tokens: GhApiToken[] = []
  let cur = ''
  let inTok = false
  let tokQuote: "'" | '"' | null = null
  let quote: "'" | '"' | null = null
  let closedQuote = false

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!
    if (quote !== null) {
      if (ch === quote) {
        quote = null
        closedQuote = true
        continue
      }
      if (ch === '\\') {
        return null
      }
      if (quote === "'" && ch === '"') {
        return null
      }
      if (quote === '"' && (ch === '$' || ch === '&' || ch === '<' || ch === '>' || ch === '^' || ch === '!')) {
        return null
      }
      cur += ch
      continue
    }
    if (ch === ' ' || ch === '\t') {
      if (inTok) {
        tokens.push({ text: cur, quote: tokQuote })
        cur = ''
        inTok = false
        tokQuote = null
        closedQuote = false
      }
      continue
    }
    if (closedQuote) {
      return null
    }
    if (ch === "'" || ch === '"') {
      if (cur.length > 0 && !cur.endsWith('=')) {
        return null
      }
      quote = ch
      tokQuote = ch
      inTok = true
      continue
    }
    if (FORBIDDEN_UNQUOTED_RE.test(ch)) {
      return null
    }
    cur += ch
    inTok = true
  }
  if (quote !== null) {
    return null
  }
  if (inTok) {
    tokens.push({ text: cur, quote: tokQuote })
  }
  return tokens
}

/** What may follow a bar in a filter: cmd.exe, where `'` quotes nothing, would start a program of that name. */
const JQ_STEP_RE =
  /^(?:[.[{("]|(?:map|select|sort_by|group_by|unique_by|max_by|min_by|unique|length|keys|values|first|last|limit|join|split|test|tostring|tonumber|to_entries|from_entries|with_entries|add|any|all|flatten|reverse|contains|startswith|endswith|not|empty|has|del|index|ascii_downcase|ascii_upcase)\b)/

function isSafeJqExpression(tok: GhApiToken, platform: NodeJS.Platform): boolean {
  const expr = tok.text
  if (!expr || expr.length > 512 || CMD_ENV_VAR_RE.test(expr) || FORBIDDEN_JQ_RE.test(expr)) {
    return false
  }
  // On Windows cmd.exe/PowerShell, unquoted jq or jq with `<`/`>`/`&`/`^`/`!` is unsafe.
  if (/[&<>^!]/.test(expr)) {
    return false
  }
  if (!expr.split('|').slice(1).every((step) => JQ_STEP_RE.test(step.trim()))) {
    return false
  }
  if (platform === 'win32' && tok.quote === '"' && expr.includes('|')) {
    return false
  }
  return true
}

function isSafeGhApiRestEndpoint(raw: string, secrets?: readonly string[]): boolean {
  if (!raw || raw.includes('://') || raw.startsWith('//') || raw.includes('\\') || raw.includes('..')) {
    return false
  }
  const stripped = raw.startsWith('/') ? raw.slice(1) : raw
  if (!stripped || /^graphql(?:$|[/?])/i.test(stripped)) {
    return false
  }
  if (!RELATIVE_REST_PATH_RE.test(stripped)) {
    return false
  }
  return !containsOutboundSecret(stripped, secrets)
}

/**
 * True ONLY for a single read-only `gh api <relative-REST-path>` GET invocation.
 * Refuses GraphQL, non-GET `-X`/`--method`, write/body flags (`-f`/`-F`/`--field`/`--raw-field`/`--input`),
 * custom headers (`-H`), alternate hosts (`--hostname`), absolute URLs, look-around/reply-only modes,
 * and sessions whose web-access policy blocks GitHub.
 */
export function isSafeGhApiReadCommand(
  rawCommand: string,
  scope: GhReadAccessScope & { platform?: NodeJS.Platform }
): boolean {
  if (
    scope.actsForOwner !== true ||
    (scope.readOnlyMode !== null && scope.readOnlyMode !== undefined) ||
    !canReachGitHubByWebPolicy(scope.webAccessPolicy)
  ) {
    return false
  }
  if (containsOutboundSecret(rawCommand, scope.secrets)) {
    return false
  }
  const cleaned = rawCommand.trim().replace(TRAILING_STDERR_RE, '').trim()
  const tokens = tokenizeGhApi(cleaned)
  if (!tokens || tokens.length < 3) {
    return false
  }
  const [bin, sub, ...rest] = tokens
  if (
    !bin ||
    bin.quote !== null ||
    (bin.text.toLowerCase() !== 'gh' && bin.text.toLowerCase() !== 'gh.exe') ||
    !sub ||
    sub.quote !== null ||
    sub.text !== 'api'
  ) {
    return false
  }
  const platform = scope.platform ?? process.platform
  let endpointCount = 0
  for (let i = 0; i < rest.length; i += 1) {
    const tok = rest[i]!
    const { text, quote } = tok
    if (quote === null && (text === '--paginate' || text === '--slurp')) {
      continue
    }
    if (quote === null && (text === '--jq' || text === '-q')) {
      const next = rest[i + 1]
      if (!next || !isSafeJqExpression(next, platform)) {
        return false
      }
      i += 1
      continue
    }
    if (text.startsWith('--jq=') || text.startsWith('-q=')) {
      const val = text.slice(text.indexOf('=') + 1)
      if (!isSafeJqExpression({ text: val, quote }, platform)) {
        return false
      }
      continue
    }
    if (quote === null && (text === '-X' || text === '--method')) {
      const next = rest[i + 1]
      if (!next || next.text.toUpperCase() !== 'GET') {
        return false
      }
      i += 1
      continue
    }
    if (quote === null && /^--method=get$/i.test(text)) {
      continue
    }
    if (text.startsWith('-') || (quote === null && text.startsWith('@'))) {
      return false
    }
    if (endpointCount > 0 || !isSafeGhApiRestEndpoint(text, scope.secrets)) {
      return false
    }
    endpointCount += 1
  }
  return endpointCount === 1
}
