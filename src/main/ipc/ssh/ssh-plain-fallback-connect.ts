import type { SshConnectionState } from '../../../shared/remote-runtime/ssh/ssh-types'
import { createCancelledConnectAttemptError } from '../../ssh/connection/reconnect/ssh-connect-attempt-cancellation'
import { rotateSshProviderAuthority } from '../../ssh/connection/authority/ssh-provider-authority'
import {
  adoptSshConnection,
  runAttributedToSshOwner
} from '../../ssh/connection/ssh-connection-attribution'
import { getSshTargetRegistryStore } from '../../ssh/targets/ssh-target-registry'
import { getSshHostServerStatus } from '../../ssh/host-server/ssh-host-server-status'
import { createSshUserDisconnectedError } from '../../ssh/connection/ssh-user-disconnect'
import { assertSshConnectsNotFenced, isCurrentConnectAttempt } from './ssh-connect-attempt-registry'
import { connectionManager } from './ssh-ipc-context'
import { publishKeptHostServer } from './ssh-host-server-connect'
import { abandonDecisionTransport } from './ssh-session-teardown'
import { isManagedServerRemovalHeld } from './ssh-host-user-disconnect'

export async function runPlainFallbackConnect(
  targetId: string,
  replacePendingTransport: boolean,
  automatic: boolean
): Promise<SshConnectionState> {
  const target = getSshTargetRegistryStore()!.getTarget(targetId)
  if (!target) {
    throw new Error(`SSH target "${targetId}" not found`)
  }
  if (automatic && (await isManagedServerRemovalHeld(target))) {
    throw createSshUserDisconnectedError(target.label)
  }
  const authority = rotateSshProviderAuthority(targetId)
  if (replacePendingTransport) {
    await connectionManager!.disconnect(targetId)
    if (!isCurrentConnectAttempt(targetId, authority)) {
      throw createCancelledConnectAttemptError()
    }
  }
  const owner = Symbol(targetId)
  try {
    const existing = connectionManager!.getConnection(targetId)
    if (!existing || existing.getState().status !== 'connected') {
      await runAttributedToSshOwner(owner, () => connectionManager!.connect(target))
    }
    assertSshConnectsNotFenced()
    if (!isCurrentConnectAttempt(targetId, authority)) {
      await abandonDecisionTransport(targetId, owner, authority)
      throw createCancelledConnectAttemptError()
    }
    const current = connectionManager!.getConnection(targetId)
    if (current) {
      adoptSshConnection(current, owner)
    }
  } catch (error) {
    await abandonDecisionTransport(targetId, owner, authority)
    if (!isCurrentConnectAttempt(targetId, authority)) {
      throw createCancelledConnectAttemptError()
    }
    throw error
  }
  const status = getSshHostServerStatus(targetId)
  const fallbackStatus =
    status?.kind === 'relay'
      ? status
      : {
          kind: 'relay' as const,
          reason: 'refused' as const,
          detail: 'Connected in plain SSH mode (Pelago runtime not active).'
        }
  return publishKeptHostServer(targetId, fallbackStatus)
}
