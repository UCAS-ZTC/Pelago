// Strict local-only CLI sign-in check reusing RateLimitState failureKind & native credential readers.
// Never uses substring error matching (e.g. `includes('auth')`), never flags auto-refreshable tokens as broken,
// and never sends any model API requests.
import { isCodexUsageSignInRequired } from '../../../shared/agent-accounts/codex/codex-auth-errors'
import type { RateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { isUsageWaitingForCli } from '../../../shared/agent-usage/status-copy/usage-waiting-for-cli'
import type { BotAgent } from '../../../shared/bot-types'
import { agyCredentialPresence } from '../../antigravity/agy-credential-presence'
import { lastAntigravityAgySignedOut } from '../../antigravity/antigravity-chat-route'
import { antigravityUserHome } from '../../antigravity/antigravity-chat-user-skills'
import { readClaudeOAuthCredentials } from '../../rate-limits/providers/claude/claude-oauth-credentials'
import { probeCodexAuthPresence } from '../../rate-limits/providers/codex/codex-auth-presence'
import { readCursorAuthSession } from '../../rate-limits/providers/cursor/cursor-auth'
import { readGrokAuthSession } from '../../rate-limits/providers/grok/grok-auth'
import { resolveOpenCodeGoApiKey } from '../../rate-limits/providers/opencode-go/opencode-go-api-key-source'

export type EmployeeSignInVerdict = 'ok' | 'signed_out' | 'unchecked'

function signInFromRateLimits(
  state: RateLimitState | null,
  agent: BotAgent
): EmployeeSignInVerdict | null {
  if (!state) {
    return null
  }
  const bucketMap: Partial<Record<BotAgent, RateLimitState['claude']>> = {
    claude: state.claude,
    codex: state.codex,
    opencode2: state.opencodeGo,
    kimi: state.kimi,
    grok: state.grok,
    antigravity: state.antigravity,
    cursor: state.cursor,
    copilot: state.copilot
  }
  const bucket = bucketMap[agent]
  if (!bucket) {
    return null
  }
  if (bucket.status === 'ok') {
    return 'ok'
  }
  const failureKind = bucket.usageMetadata?.failureKind
  if (!failureKind) {
    return null
  }
  // Auto-refreshable or live-session-rotated tokens do not require user re-login.
  if (
    isUsageWaitingForCli(bucket) ||
    failureKind === 'refreshable-credentials-without-token' ||
    failureKind === 'deferred-by-live-session' ||
    (bucket.provider === 'claude' && failureKind === 'delegated-refresh-required')
  ) {
    return 'ok'
  }
  if (failureKind === 'missing-credentials' || failureKind === 'missing-scope') {
    return 'signed_out'
  }
  // Only providers that cannot auto-refresh an expired token treat `stale-token` as requiring user sign-in.
  if (
    failureKind === 'stale-token' &&
    (isCodexUsageSignInRequired(bucket) ||
      bucket.provider === 'cursor' ||
      bucket.provider === 'opencode-go')
  ) {
    return 'signed_out'
  }
  return null
}

/** Local-only sign-in check reusing structured rate-limit failure kinds and native credential presence readers. */
export async function defaultCheckAgentSignIn(
  agent: BotAgent,
  rateState: RateLimitState | null,
  signal: AbortSignal
): Promise<EmployeeSignInVerdict> {
  const fromRate = signInFromRateLimits(rateState, agent)
  if (fromRate !== null) {
    return fromRate
  }
  if (agent === 'codex') {
    const presence = await probeCodexAuthPresence(undefined, { signal, timeoutMs: 3_000 })
    return presence === 'present' ? 'ok' : presence === 'absent' ? 'signed_out' : 'unchecked'
  }
  if (agent === 'claude') {
    if (process.env.ANTHROPIC_API_KEY?.trim()) {
      return 'ok'
    }
    const creds = await readClaudeOAuthCredentials()
    if (creds.token || creds.hasRefreshableCredentials) {
      return 'ok'
    }
    return creds.unavailable ? 'unchecked' : 'signed_out'
  }
  if (agent === 'antigravity') {
    if (lastAntigravityAgySignedOut() === true) {
      return 'signed_out'
    }
    const presence = await agyCredentialPresence(antigravityUserHome(process.env), { signal })
    return presence === 'present' ? 'ok' : presence === 'absent' ? 'signed_out' : 'unchecked'
  }
  if (agent === 'grok') {
    const res = readGrokAuthSession()
    return res.status === 'ok' ? 'ok' : res.status === 'missing' ? 'signed_out' : 'unchecked'
  }
  if (agent === 'cursor') {
    const res = await readCursorAuthSession()
    return res.status === 'ok' ? 'ok' : res.status === 'missing' ? 'signed_out' : 'unchecked'
  }
  if (agent === 'opencode2') {
    const res = await resolveOpenCodeGoApiKey({})
    return res.status === 'found' ? 'ok' : res.status === 'missing' ? 'signed_out' : 'unchecked'
  }
  return 'unchecked'
}
