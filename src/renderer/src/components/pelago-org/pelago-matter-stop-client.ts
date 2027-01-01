// Asks the host what stopping a task would stop besides it.
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { MatterStopPreview } from '../../../../shared/ztc-bots/pelago-matter-stop-contract'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

export function previewPelagoMatterStopRpc(
  delegationId: string,
  target: PelagoOrgRpcTarget
): Promise<{ preview: MatterStopPreview }> {
  return callRuntimeRpc(target, 'bots.delegation.stopPreview', { delegationId })
}
