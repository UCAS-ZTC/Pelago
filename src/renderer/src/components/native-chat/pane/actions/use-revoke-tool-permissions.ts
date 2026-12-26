// Shared hook invoking `agentSession.revokeToolPermissions` for Direct & external ACP sessions (W0-05).
import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'

/** Structured providers whose runtime adapter implements session-scoped tool permission revocation. */
const REVOKE_TOOL_PERMISSIONS_SUPPORTED_AGENTS: ReadonlySet<string> = new Set([
  'pelago-direct',
  'grok',
  'opencode',
  'opencode2',
  'omp',
  'antigravity',
  'aug',
  'cline',
  'codebuddy',
  'copilot',
  'cursor',
  'devin',
  'droid',
  'dsh',
  'goose',
  'hermes',
  'kilo',
  'kimi',
  'kiro',
  'mimo-code',
  'qwen-code'
])

/** Returns true for Pelago Direct and external ACP providers that support session tool permission revocation. */
export function supportsSessionToolPermissionRevoke(agent: string | null | undefined): boolean {
  return typeof agent === 'string' && REVOKE_TOOL_PERMISSIONS_SUPPORTED_AGENTS.has(agent)
}

type RevokeToolPermissionsResponse = {
  ok: true
  sessionId: string
  revokedCount: number
  supported: boolean
}

export function useRevokeToolPermissions(
  sessionId: string,
  executionHostId?: ExecutionHostId | null,
  agent?: string | null
): { pending: boolean; supported: boolean; revoke: () => Promise<void> } {
  const t = useTranslate()
  const [pending, setPending] = useState(false)
  const supported = supportsSessionToolPermissionRevoke(agent)

  const revoke = useCallback(async () => {
    if (pending || !sessionId || !supported) {
      return
    }
    setPending(true)
    try {
      const target = ipcOrRuntimeTargetForHostId(executionHostId) ?? { kind: 'local' as const }
      const result = await callRuntimeRpc<RevokeToolPermissionsResponse>(
        target,
        'agentSession.revokeToolPermissions',
        { sessionId }
      )
      if (!result.supported) {
        setPending(false)
        return
      }
      if (result.revokedCount > 0) {
        toast.success(
          t(
            'components.native-chat.revokeToolPermissionsSuccess',
            'Revoked {{count}} tool permissions for this session.',
            {
              count: result.revokedCount,
              defaultValue_one: 'Revoked {{count}} tool permission for this session.'
            }
          )
        )
      } else {
        toast.info(
          t(
            'components.native-chat.revokeToolPermissionsEmpty',
            'No session tool permissions to revoke.'
          )
        )
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t(
              'components.native-chat.revokeToolPermissionsFailed',
              'Could not revoke tool permissions.'
            )
      )
    }
    setPending(false)
  }, [executionHostId, pending, sessionId, supported, t])

  return { pending, supported, revoke }
}
