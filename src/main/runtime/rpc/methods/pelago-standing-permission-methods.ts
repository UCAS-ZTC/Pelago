// Strictly local-desktop owner-only RPC methods for Pelago persistent standing permissions.
import {
  PELAGO_STANDING_ALLOW_METHOD,
  PELAGO_STANDING_LIST_METHOD,
  PELAGO_STANDING_REVOKE_METHOD,
  PelagoStandingAllowParams,
  PelagoStandingListParams,
  PelagoStandingRevokeParams,
  type PelagoStandingListResult
} from '../../../../shared/ztc-bots/pelago-standing-permission'
import {
  allowStandingPermission,
  listAllStandingPermissions,
  revokeStandingPermission
} from '../../../bots/pelago-org/pelago-standing-permissions'
import { defineMethod } from '../core'
import { localDesktopOwnerOnly } from './bots-caller-gates'

export const PELAGO_STANDING_PERMISSION_METHODS = [
  defineMethod({
    name: PELAGO_STANDING_LIST_METHOD,
    permission: 'workspace',
    params: PelagoStandingListParams,
    handler: async (_params, context): Promise<PelagoStandingListResult> => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can view standing permissions.'
      )
      return { permissions: await listAllStandingPermissions(context.runtime) }
    }
  }),

  defineMethod({
    name: PELAGO_STANDING_ALLOW_METHOD,
    permission: 'workspace',
    params: PelagoStandingAllowParams,
    handler: async (params, context) => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can grant standing permissions.'
      )
      return { permission: await allowStandingPermission(context.runtime, params) }
    }
  }),

  defineMethod({
    name: PELAGO_STANDING_REVOKE_METHOD,
    permission: 'workspace',
    params: PelagoStandingRevokeParams,
    handler: async (params, context) => {
      localDesktopOwnerOnly(
        context,
        'Only the local desktop owner can revoke standing permissions.'
      )
      return { revoked: await revokeStandingPermission(context.runtime, params.id) }
    }
  })
] as const
