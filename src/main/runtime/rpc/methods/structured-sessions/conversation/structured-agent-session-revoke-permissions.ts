// RPC handler clearing in-memory session-scoped tool permissions for Pelago Direct and external ACP sessions (W0-05).
import { AgentSessionRevokePermissionsParams } from '../../../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-revoke-permissions-params'
import { defineMethod } from '../../../core'
import { requireInstalledStructuredHost } from '../creation/structured-agent-session-gate'

export type AgentSessionRevokePermissionsResult = {
  ok: true
  sessionId: string
  revokedCount: number
  supported: boolean
}

export const STRUCTURED_AGENT_SESSION_REVOKE_PERMISSIONS_METHODS = [
  defineMethod({
    name: 'agentSession.revokeToolPermissions',
    permission: 'workspace',
    params: AgentSessionRevokePermissionsParams,
    handler: async ({ sessionId }, ctx): Promise<AgentSessionRevokePermissionsResult> => {
      const host = await requireInstalledStructuredHost(ctx, sessionId)
      const saved = host.deps.store.getRecord(sessionId)
      const revoke =
        saved && host.deps.agents.registration(saved.provider)?.adapter.revokeSessionPermissions
      if (!revoke) {
        return { ok: true, sessionId, revokedCount: 0, supported: false }
      }
      const result = await revoke(sessionId)
      return {
        ok: true,
        sessionId,
        revokedCount: Math.max(0, result.revokedCount),
        supported: true
      }
    }
  })
]
