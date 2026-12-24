// Electron-free SSRF, domain policy, secret leak, Unicode & CAPTCHA/anti-bot redline guards for Controlled Browser (R2-2).
import { isIP } from 'node:net'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { assertUpstreamUrlAllowed } from '../model-fabric/model-fabric-address-guard'
import { stripBracketsAndZone } from '../model-fabric/model-fabric-ip-parsing'
import { getRegisteredInternalLoopbackControlPorts } from './internal-loopback-ports'
import { assertPublicWebUrlSyntactic, containsOutboundSecret } from './pelago-direct-web-url-guard'

export const CONTROLLED_BROWSER_MAX_URL_LENGTH = 2048

const INTERNAL_CONTROL_TOKEN_RE = /\b(?:orca_botcli|plg_a2a)_[A-Za-z0-9_-]{8,}\b/i
const UNSAFE_UNICODE_FORMAT_RE = /[\p{Cf}\p{Cc}]+/gu

export const CAPTCHA_URL_RE =
  /(?:recaptcha|hcaptcha|challenges\.cloudflare\.com\/turnstile|geetest|captcha|arkoselabs|funcaptcha|datadome|perimeterx|aws-waf)/i

const CAPTCHA_TEXT_RE =
  /(?:verify\s+you\s+are\s+human|i['\u2019]?m\s+not\s+a\s+robot|checking\s+your\s+browser\s+before\s+accessing|attention\s+required!\s*\|\s*cloudflare|please\s+complete\s+the\s+security\s+check|complete\s+the\s+captcha|\u8bf7\u5b8c\u6210\u5b89\u5168\u9a8c\u8bc1|\u8bf7\u5b8c\u6210\u4eba\u673a\u9a8c\u8bc1|\u4eba\u673a\u8eab\u4efd\u9a8c\u8bc1|\u62d6\u52a8\u6ed1\u5757\u5b8c\u6210\u62fc\u56fe|\u6ed1\u52a8\u9a8c\u8bc1|\u5b89\u5168\u9a8c\u8bc1\u4e2d|\u70b9\u51fb\u5b8c\u6210\u9a8c\u8bc1|\u56fe\u5f62\u9a8c\u8bc1\u7801)/i

const CAPTCHA_ELEMENT_RE =
  /(?:recaptcha|hcaptcha|cf-turnstile|turnstile|geetest|arkose|funcaptcha|datadome|perimeterx|aws-waf|captcha|verify\s+you\s+are\s+human|i['\u2019]?m\s+not\s+a\s+robot|\u6ed1\u5757\u9a8c\u8bc1|\u4eba\u673a\u9a8c\u8bc1|\u56fe\u5f62\u9a8c\u8bc1\u7801|\u5b89\u5168\u9a8c\u8bc1|\u9a8c\u8bc1\u7801)/i

function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

/** Strips invisible Unicode format chars (`\p{Cf}` BiDi/zero-width/Tag chars) & collapses newlines for safe single-line output. */
export function sanitizeControlledBrowserSingleLine(raw: string, maxLen = 200): string {
  return raw
    .replace(UNSAFE_UNICODE_FORMAT_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

/** Strips invisible Unicode format/control chars while preserving safe newlines/tabs for structured snapshots. */
export function sanitizeControlledBrowserMultiline(raw: string): string {
  return raw.replace(UNSAFE_UNICODE_FORMAT_RE, (match) => match.replace(/[^\n\t\r]/g, ''))
}

/** Checks strictly for active Pelago vault secrets or internal control tokens (safe for OAuth/SSO URLs). */
export function containsExactVaultOrControlSecret(
  text: string,
  vaultSecrets: readonly string[] = []
): boolean {
  if (!text) {
    return false
  }
  if (INTERNAL_CONTROL_TOKEN_RE.test(text)) {
    return true
  }
  if (vaultSecrets.length === 0) {
    return false
  }
  let decoded = text
  try {
    decoded = decodeURIComponent(text)
  } catch {
    decoded = text
  }
  const lowerRaw = text.toLowerCase()
  const lowerDecoded = decoded.toLowerCase()
  for (const rawSecret of vaultSecrets) {
    const secret = rawSecret.trim()
    if (secret.length < 6) {
      continue
    }
    const lowerSecret = secret.toLowerCase()
    const encodedLower = encodeURIComponent(secret).toLowerCase()
    if (
      lowerRaw.includes(lowerSecret) ||
      lowerRaw.includes(encodedLower) ||
      lowerDecoded.includes(lowerSecret)
    ) {
      return true
    }
  }
  return false
}

/**
 * E2E-only strict loopback opt-in: ONLY active when running inside an isolated E2E userData dir
 * AND pinned to ONE explicit non-internal port on `127.0.0.1` so production SSRF is never weakened.
 */
export function resolveE2eAllowedLoopbackPort(env: NodeJS.ProcessEnv = process.env): number | null {
  if (!env.ORCA_E2E_USER_DATA_DIR?.trim()) {
    return null
  }
  const raw = env.PELAGO_E2E_ALLOW_BROWSER_LOOPBACK_PORT?.trim()
  if (!raw || !/^\d{1,5}$/.test(raw)) {
    return null
  }
  const port = Number.parseInt(raw, 10)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    return null
  }
  if (getRegisteredInternalLoopbackControlPorts().includes(port)) {
    return null
  }
  return port
}

export function isE2ePinnedLoopbackUrl(rawUrl: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const allowedPort = resolveE2eAllowedLoopbackPort(env)
  if (allowedPort === null) {
    return false
  }
  const trimmed = rawUrl.trim()
  if (!trimmed || hasControlChar(trimmed)) {
    return false
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' || parsed.username || parsed.password) {
      return false
    }
    const host = stripBracketsAndZone(parsed.hostname).toLowerCase()
    const port = parsed.port ? Number.parseInt(parsed.port, 10) : 80
    return host === '127.0.0.1' && port === allowedPort
  } catch {
    return false
  }
}

/**
 * Validates a URL syntactically for Controlled Browser navigation or subrequests.
 * Strictly blocks non-http(s), control chars, embedded secrets, private/loopback/IMDS/6to4 hosts & domain violations.
 */
export function assertControlledBrowserUrlSyntactic(
  rawUrl: string,
  options: {
    domainPolicy?: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
    enforceDomainPolicy?: boolean
    enforceAllowlist?: boolean
    strictSecretPatterns?: boolean
    vaultSecrets?: readonly string[]
    env?: NodeJS.ProcessEnv
  } = {}
): URL {
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.length > CONTROLLED_BROWSER_MAX_URL_LENGTH || hasControlChar(trimmed)) {
    throw new Error('Controlled browser URL must be a valid non-empty http(s) URL (max 2048 chars).')
  }
  const strictSecrets = options.strictSecretPatterns !== false
  if (strictSecrets) {
    if (containsOutboundSecret(trimmed, options.vaultSecrets)) {
      throw new Error('Refusing browser navigation because the URL appears to contain secret material.')
    }
  } else if (containsExactVaultOrControlSecret(trimmed, options.vaultSecrets)) {
    throw new Error('Refusing browser request because the URL contains protected vault/control secret material.')
  }
  if (isE2ePinnedLoopbackUrl(trimmed, options.env)) {
    return new URL(trimmed)
  }
  const effectivePolicy =
    options.domainPolicy && options.enforceAllowlist === false
      ? { allowedDomains: [], blockedDomains: options.domainPolicy.blockedDomains }
      : options.domainPolicy
  if (!strictSecrets) {
    // Pass sanitized placeholder query to syntactic host/port/domain guard while preserving exact vault secret check above.
    const parsed = new URL(trimmed)
    const strippedForHostCheck = `${parsed.protocol}//${parsed.username ? `${parsed.username}@` : ''}${parsed.host}${parsed.pathname}`
    assertPublicWebUrlSyntactic(strippedForHostCheck, {
      domainPolicy: effectivePolicy,
      enforceDomainPolicy: options.enforceDomainPolicy !== false,
      vaultSecrets: []
    })
    return parsed
  }
  return assertPublicWebUrlSyntactic(trimmed, {
    domainPolicy: effectivePolicy,
    enforceDomainPolicy: options.enforceDomainPolicy !== false,
    vaultSecrets: options.vaultSecrets
  })
}

export type CheckedControlledBrowserUrl = {
  url: URL
  dialableAddresses: string[]
  isE2eLoopback: boolean
}

/**
 * Full syntactic + live DNS resolution SSRF guard returning validated dialable IPs for dial-time pinning.
 * Rejects FakeIP / paired FakeIPv6 ULA (`fc00::/18`) unless an explicit upstream proxy is handling DNS.
 */
export async function assertControlledBrowserUrlAllowedWithIps(
  rawUrl: string,
  options: {
    domainPolicy?: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
    enforceDomainPolicy?: boolean
    enforceAllowlist?: boolean
    strictSecretPatterns?: boolean
    allowFakeIpWithUpstreamProxy?: boolean
    vaultSecrets?: readonly string[]
    resolveDns?: AddressLookup
    env?: NodeJS.ProcessEnv
  } = {}
): Promise<CheckedControlledBrowserUrl> {
  const parsed = assertControlledBrowserUrlSyntactic(rawUrl, options)
  if (isE2ePinnedLoopbackUrl(parsed.toString(), options.env)) {
    return { url: parsed, dialableAddresses: ['127.0.0.1'], isE2eLoopback: true }
  }
  const checked = await assertUpstreamUrlAllowed(parsed.toString(), {
    allowPrivateNetwork: false,
    resolve: options.resolveDns
  })
  if (checked.usedFakeIp && !options.allowFakeIpWithUpstreamProxy) {
    throw new Error(
      `Blocked direct connection to FakeIP/ULA address resolved for "${parsed.hostname}" without an active system proxy.`
    )
  }
  const safeDialable = checked.dialableAddresses.filter((ip) => isIP(stripBracketsAndZone(ip)) !== 0)
  if (safeDialable.length === 0) {
    throw new Error(`No safe dialable IP addresses resolved for "${parsed.hostname}".`)
  }
  return { url: parsed, dialableAddresses: safeDialable, isE2eLoopback: false }
}

/** Backwards-compatible wrapper returning the validated URL. */
export async function assertControlledBrowserUrlAllowed(
  rawUrl: string,
  options: Parameters<typeof assertControlledBrowserUrlAllowedWithIps>[1] = {}
): Promise<URL> {
  const checked = await assertControlledBrowserUrlAllowedWithIps(rawUrl, options)
  return checked.url
}

/** Normalizes semantic element ref inputs (`e5`, `@e5`, `ref=e5`) into canonical `e5` or null. */
export function normalizeBrowserElementRef(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null
  }
  const trimmed = raw.trim().replace(/^@/, '').replace(/^ref=/i, '').toLowerCase()
  return /^e[1-9]\d{0,3}$/.test(trimmed) ? trimmed : null
}

/** Detects CAPTCHA / human-verification / anti-bot gates so Pelago NEVER attempts to bypass them. */
export function detectControlledBrowserChallenge(input: {
  url: string
  title: string
  visibleText: string
  iframeSrcs?: readonly string[]
  captchaMarkers?: readonly string[]
}): { detected: boolean; reason?: string } {
  if (CAPTCHA_URL_RE.test(input.url)) {
    return { detected: true, reason: 'Anti-bot or CAPTCHA verification page detected in URL.' }
  }
  const hitFrame = input.iframeSrcs?.find((src) => CAPTCHA_URL_RE.test(src))
  if (hitFrame) {
    return { detected: true, reason: 'Embedded CAPTCHA / human-verification challenge iframe detected.' }
  }
  if (input.captchaMarkers && input.captchaMarkers.length > 0) {
    return { detected: true, reason: `CAPTCHA or human-verification widget detected (${input.captchaMarkers[0]}).` }
  }
  const sample = `${input.title}\n${input.visibleText}`
  if (CAPTCHA_TEXT_RE.test(sample)) {
    return { detected: true, reason: 'Human verification / anti-bot challenge prompt detected on page.' }
  }
  return { detected: false }
}

/** Returns true if a target interactive element looks like a CAPTCHA / anti-bot verification control. */
export function isCaptchaLikeElementDescriptor(descriptor: string): boolean {
  return CAPTCHA_ELEMENT_RE.test(descriptor)
}

export const OWNER_LOGIN_ADVISORY =
  'Do NOT attempt to solve or bypass CAPTCHAs, anti-bot checks, or MFA prompts. Ask the Founder to click "Open Controlled Browser for Owner Login" right in chat (or open Shared Brain -> Defaults -> Controlled Built-in Browser) to complete sign-in/verification manually in the isolated browser profile, then continue.'
