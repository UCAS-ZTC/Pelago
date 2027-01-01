// What the window asks the host about one matter.
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  PelagoMatterDetails,
  PelagoMatterInstructResult,
  PelagoMatterRef
} from '../../../../shared/ztc-bots/pelago-matter-contract'
import type { PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'

/** Null: this belongs to no matter. */
export const fetchPelagoMatter = async (
  ref: PelagoMatterRef,
  target: PelagoOrgRpcTarget
): Promise<PelagoMatterDetails | null> =>
  (await callRuntimeRpc<{ matter: PelagoMatterDetails | null }>(target, 'bots.matter.details', { ref })).matter

export const instructPelagoMatter = (
  ref: PelagoMatterRef,
  text: string,
  target: PelagoOrgRpcTarget
): Promise<PelagoMatterInstructResult> => callRuntimeRpc(target, 'bots.matter.instruct', { ref, text })
