// Shared hook invoking `agentSession.revokeToolPermissions` for Direct & external ACP sessions (W0-05).
import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { ipcOrRuntimeTargetForHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'

type RevokeToolPermissionsResponse = {
  ok: true
  sessionId: string
  revokedCount: number
  supported: boolean
}

export function useRevokeToolPermissions(
  sessionId: string,
  executionHostId?: ExecutionHostId | null
): { pending: boolean; revoke: () => Promise<void> } {
  const t = useTranslate()
  const [pending, setPending] = useState(false)

  const revoke = useCallback(async () => {
    if (pending || !sessionId) {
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
    } finally {
      setPending(false)
    }
  }, [executionHostId, pending, sessionId, t])

  return { pending, revoke }
}
