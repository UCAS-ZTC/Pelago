// Reads single delegated tasks by id, however old they are.
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { isUnsupportedBriefingRpcMethodError } from '@/components/ztc-dashboard/pelago-briefing-rpc-errors'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { hasRuntimeRpcErrorCode } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationState } from '../../../../shared/ztc-bots/pelago-owner-waiting-contract'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

/** The host is older, or this is a browser, which hosts refuse these reads: the newest tasks are all there is. */
export function cannotReadSingleTasks(error: unknown): boolean {
  return (
    isUnsupportedBriefingRpcMethodError(error) ||
    (isWebClientLocation() && hasRuntimeRpcErrorCode(error, 'invalid_argument'))
  )
}

/** Null when the host knows no such task. */
export async function fetchPelagoDelegation(
  delegationId: string,
  target: PelagoOrgRpcTarget
): Promise<PelagoDelegationRecord | null> {
  const { delegation } = await callRuntimeRpc<{ delegation: PelagoDelegationRecord | null }>(
    target,
    'bots.delegation.get',
    { delegationId }
  )
  return delegation
}

export async function fetchPelagoDelegationStates(
  ids: readonly string[],
  target: PelagoOrgRpcTarget
): Promise<PelagoDelegationState[]> {
  const { states } = await callRuntimeRpc<{ states: PelagoDelegationState[] }>(
    target,
    'bots.delegation.states',
    { ids }
  )
  return states
}
