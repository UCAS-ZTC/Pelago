// Resolves the per-conversation temporary scratch folder created by Antigravity (`.../brain/<id>/scratch`),
// strictly scoped to the active Antigravity session so one conversation can never read another's scratch.
import { join } from 'node:path'
import { isLegacyAgentSessionAccountHome } from '../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import { agentSessionProviderHandleChainHead } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { agyOrcaHomeArgs, antigravityOrcaHomeFolder } from './antigravity-agy-orca-home'
import { isSafeAntigravityConversationId, resolveAntigravityBrainDir } from './antigravity-brain-paths'

type ScratchRecord = Pick<AgentSessionRecord, 'provider' | 'providerHandleChain' | 'accountHome'>

/** Returns the Antigravity scratch folder for this exact conversation, or null for any other engine/session. */
export function resolveAntigravityConversationScratchDir(
  record: ScratchRecord | null | undefined,
  providerSessionId?: string | null,
  fallbackHome?: string
): string | null {
  if (!record || record.provider !== 'antigravity') {
    return null
  }
  const conversationId =
    providerSessionId?.trim() ||
    agentSessionProviderHandleChainHead(record.providerHandleChain)?.handle.nativeId?.trim() ||
    ''
  if (!isSafeAntigravityConversationId(conversationId)) {
    return null
  }
  const args =
    antigravityOrcaHomeFolder(record.accountHome) !== null ? agyOrcaHomeArgs(record.accountHome) : []
  const env: Record<string, string> =
    isLegacyAgentSessionAccountHome(record.accountHome) &&
    record.accountHome.variable === 'GEMINI_HOME' &&
    record.accountHome.path.trim() !== ''
      ? { GEMINI_HOME: record.accountHome.path }
      : {}
  const brainDir = resolveAntigravityBrainDir({ args, env }, fallbackHome)
  return join(brainDir, conversationId, 'scratch')
}
