// Typed renderer RPC helpers for standing ("do not ask again") permissions.
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  PELAGO_STANDING_ALLOW_METHOD,
  PELAGO_STANDING_LIST_METHOD,
  PELAGO_STANDING_REVOKE_METHOD,
  type PelagoStandingListResult,
  type PelagoStandingPermission,
  type PelagoStandingWhat
} from '../../../../shared/ztc-bots/pelago-standing-permission'
import type { PelagoOrgRpcTarget } from './pelago-org-client'

const defaultTarget = (): PelagoOrgRpcTarget => ownBotHost().target

export async function listPelagoStandingPermissions(
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<PelagoStandingPermission[]> {
  const result = await callRuntimeRpc<Partial<PelagoStandingListResult> | null | undefined>(
    target,
    PELAGO_STANDING_LIST_METHOD,
    {}
  )
  if (!Array.isArray(result?.permissions)) {
    throw new Error('The host gave no list of what was allowed.')
  }
  return result.permissions
}

export async function allowPelagoStandingPermission(
  params: { botId: string | null; what: PelagoStandingWhat },
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<unknown> {
  return callRuntimeRpc(target, PELAGO_STANDING_ALLOW_METHOD, params)
}

export async function revokePelagoStandingPermission(
  id: string,
  target: PelagoOrgRpcTarget = defaultTarget()
): Promise<unknown> {
  return callRuntimeRpc(target, PELAGO_STANDING_REVOKE_METHOD, { id })
}

/** Permissions that apply to `botId`: those granted for this employee plus company-wide ones (`bot === null`). */
export function countStandingPermissionsForBot(
  permissions: readonly PelagoStandingPermission[],
  botId: string
): number {
  return permissions.filter((entry) => entry.bot === null || entry.bot.id === botId).length
}

/** Whole-server standing permission matching a tool server row in the company tools table. */
export function findToolServerStandingPermission(
  permissions: readonly PelagoStandingPermission[],
  serverId: string
): PelagoStandingPermission | null {
  return (
    permissions.find(
      (entry) =>
        entry.bot === null &&
        entry.what.kind === 'tool' &&
        entry.what.serverId === serverId &&
        entry.what.tool === null
    ) ?? null
  )
}
