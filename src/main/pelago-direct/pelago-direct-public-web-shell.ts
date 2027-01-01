// Strict allowlist for read-only public web shell commands (`curl -s`, `Invoke-RestMethod`/`Invoke-WebRequest`).
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'
import { wasOwnPageLook } from './pelago-direct-own-page-looks'
import { splitReadOnlyChain, splitTrailingPlainFilters } from './pelago-direct-readonly-chain'
import { assertPublicWebUrlSyntactic, containsOutboundSecret } from './pelago-direct-web-url-guard'

export type PublicWebShellScope = {
  actsForOwner?: boolean
  readOnlyMode?: ReadOnlySessionMode | null
  webAccessPolicy?: PelagoWebAccessPolicy
  secrets?: readonly string[]
}

export type SafePublicWebShellMatch = {
  kind: 'curl' | 'powershell_web'
  url: string
  host: string
  hadPipe: boolean
  baseCommand: string
}

const CURL_SHORT_SAFE_RE = /^-[sSf]{1,4}$/
const CURL_LONG_BOOL_FLAGS = new Set(['--silent', '--show-error', '--fail'])
const CURL_TIMEOUT_FLAGS = new Set(['-m', '--max-time', '--connect-timeout'])
const TIMEOUT_SECS_RE = /^(?:[1-9]\d?|1[01]\d|120)$/
const PS_WEB_PROGRAMS = new Set(['invoke-restmethod', 'invoke-webrequest', 'irm', 'iwr'])

const PUBLIC_WEB_CLIENT_SEGMENT_RE =
  /(?:^|[;&|\r\n(]\s*)(?:["']?(?:[^\s"'/\\]+[\\/])?)?(?:curl|invoke-restmethod|invoke-webrequest|irm|iwr)(?:\.exe)?(?=$|[\s"'`;&|<>])/i
const WEB_SCRIPT_RE =
  /(?:^|[;&|\r\n(]\s*)(?:node|python|python3|py)(?:\.exe)?\s+-[ec]\s/i
const URL_IN_CMD_RE = /https?:\/\/[^\s"'`<>)\\]+/gi

export const PUBLIC_WEB_SHELL_UNTRUSTED_LABEL = 'External public web shell output'
export const PUBLIC_WEB_SCRIPT_WEB_FETCH_HINT =
  'To read a public web page or API without approval, use web_fetch instead of running a script.'

function validatePublicUrl(
  rawUrl: string,
  scope: PublicWebShellScope
): { url: string; host: string } | null {
  if (
    !rawUrl ||
    !/^https?:\/\//i.test(rawUrl) ||
    /[{}[\]@\\]/.test(rawUrl) ||
    !scope.webAccessPolicy?.enabled
  ) {
    return null
  }
  try {
    const parsed = assertPublicWebUrlSyntactic(rawUrl, {
      domainPolicy: scope.webAccessPolicy,
      enforceDomainPolicy: true,
      vaultSecrets: scope.secrets
    })
    return { url: parsed.toString(), host: parsed.hostname.toLowerCase() }
  } catch {
    return null
  }
}

function matchCurlView(
  tokens: NonNullable<ReturnType<typeof tokenizeStrictSingleCommand>>,
  scope: PublicWebShellScope
): { url: string; host: string } | null {
  let targetUrl: string | null = null
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    const { text, wasQuoted } = tok
    if (!wasQuoted && (text.startsWith('@') || text === '--%')) {
      return null
    }
    if (!wasQuoted && (CURL_SHORT_SAFE_RE.test(text) || CURL_LONG_BOOL_FLAGS.has(text))) {
      continue
    }
    if (!wasQuoted && CURL_TIMEOUT_FLAGS.has(text)) {
      const next = tokens[i + 1]
      if (!next || next.wasQuoted || !TIMEOUT_SECS_RE.test(next.text)) {
        return null
      }
      i += 1
      continue
    }
    if (!wasQuoted && /^--(?:max-time|connect-timeout)=(?:[1-9]\d?|1[01]\d|120)$/.test(text)) {
      continue
    }
    if (text.startsWith('-') || text.includes('@')) {
      return null
    }
    if (targetUrl !== null) {
      return null
    }
    targetUrl = text
  }
  return targetUrl ? validatePublicUrl(targetUrl, scope) : null
}

function matchPowerShellWebView(
  tokens: NonNullable<ReturnType<typeof tokenizeStrictSingleCommand>>,
  scope: PublicWebShellScope
): { url: string; host: string } | null {
  let targetUrl: string | null = null
  for (let i = 1; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    const { text, wasQuoted } = tok
    const low = text.toLowerCase()
    if (!wasQuoted && (text.startsWith('@') || text === '--%')) {
      return null
    }
    if (!wasQuoted && low === '-usebasicparsing') {
      continue
    }
    if (!wasQuoted && low === '-uri') {
      const next = tokens[i + 1]
      if (!next || targetUrl !== null) {
        return null
      }
      targetUrl = next.text
      i += 1
      continue
    }
    if (!wasQuoted && low === '-method') {
      const next = tokens[i + 1]
      if (!next || next.text.toLowerCase() !== 'get') {
        return null
      }
      i += 1
      continue
    }
    if (!wasQuoted && low === '-timeoutsec') {
      const next = tokens[i + 1]
      if (!next || next.wasQuoted || !TIMEOUT_SECS_RE.test(next.text)) {
        return null
      }
      i += 1
      continue
    }
    if (text.startsWith('-')) {
      return null
    }
    if (targetUrl !== null) {
      return null
    }
    targetUrl = text
  }
  return targetUrl ? validatePublicUrl(targetUrl, scope) : null
}

/**
 * Matches a single read-only public web shell read (`curl -s` without `-L`, or `Invoke-RestMethod` /
 * `Invoke-WebRequest` GET-only), optionally piped into pure output filters (`head`, `Select-Object`, `ConvertFrom-Json`).
 * Enforces the exact same public URL, domain policy, and outbound-secret guards as `web_fetch`.
 */
export function matchSafePublicWebShellRead(
  command: string,
  scope: PublicWebShellScope
): SafePublicWebShellMatch | null {
  if (
    scope.actsForOwner !== true ||
    (scope.readOnlyMode !== null && scope.readOnlyMode !== undefined) ||
    scope.webAccessPolicy?.enabled !== true
  ) {
    return null
  }
  if (containsOutboundSecret(command, scope.secrets)) {
    return null
  }
  const chain = splitReadOnlyChain(command)
  if (!chain || chain.length !== 1) {
    return null
  }
  const split = splitTrailingPlainFilters(chain[0]!, { allowWindowsNul: true })
  if (!split) {
    return null
  }
  const tokens = tokenizeStrictSingleCommand(split.view)
  if (!tokens || tokens.length < 2 || tokens[0]!.wasQuoted) {
    return null
  }
  const prog = tokens[0]!.text.toLowerCase().replace(/\.exe$/, '')
  if (prog === 'curl') {
    const matched = matchCurlView(tokens, scope)
    return matched
      ? { kind: 'curl', ...matched, hadPipe: split.hadPipe, baseCommand: split.view }
      : null
  }
  if (PS_WEB_PROGRAMS.has(prog)) {
    const matched = matchPowerShellWebView(tokens, scope)
    return matched
      ? { kind: 'powershell_web', ...matched, hadPipe: split.hadPipe, baseCommand: split.view }
      : null
  }
  return null
}

/** A shell client cannot be held to the web rules on its way: the name may lead into the local network, and PowerShell
 *  follows a redirect there. Pelago's own reader checks every step, so the same page is read with it, unasked. */
export function publicWebShellRedirectReason(
  command: string,
  scope: PublicWebShellScope,
  onOtherEngine: boolean
): string | null {
  // What a script behind the bar would work out, the employee works out from the page itself.
  const [page, ...behind] = command.split('|')
  const isForScript = /^\s*(?:node|python3?|py|jq)(?:\.exe)?\s/i.test(behind[0] ?? '')
  const found = matchSafePublicWebShellRead(isForScript ? (page ?? '') : command, scope)
  if (!found) {
    return null
  }
  return onOtherEngine
    ? `Nothing was run. Read this address with Pelago's own command: pelago bot web read --url '${found.url.replaceAll("'", '%27')}'`
    : `Nothing was run. Read this address with web_fetch: ${found.url}`
}

/** True when a shell command invokes `curl`, `Invoke-RestMethod`, or `Invoke-WebRequest` in any segment. */
export function commandInvokesPublicWebClient(command: string): boolean {
  return command.trim() !== '' && PUBLIC_WEB_CLIENT_SEGMENT_RE.test(command) && !wasOwnPageLook(command)
}

export function publicWebShellUntrustedSourceLabel(command: string): string | undefined {
  return commandInvokesPublicWebClient(command) ? PUBLIC_WEB_SHELL_UNTRUSTED_LABEL : undefined
}

/** Returns a short hint suggesting `web_fetch` when a `node -e` / `python -c` command fetches public URL(s). */
export function publicWebScriptWebFetchHint(
  command: string,
  scope: PublicWebShellScope
): string | null {
  if (scope.webAccessPolicy?.enabled !== true || !WEB_SCRIPT_RE.test(command)) {
    return null
  }
  const urls = command.match(URL_IN_CMD_RE) ?? []
  if (urls.length === 0) {
    return null
  }
  return urls.every((url) => validatePublicUrl(url, scope) !== null)
    ? PUBLIC_WEB_SCRIPT_WEB_FETCH_HINT
    : null
}
