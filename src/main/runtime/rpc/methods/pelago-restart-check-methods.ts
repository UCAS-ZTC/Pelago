// RPC methods for reading and dismissing Pelago post-restart self-check findings.
import {
  PelagoRestartCheckDismissParams,
  PelagoRestartCheckGetParams,
  emptyPelagoRestartCheckReport
} from '../../../../shared/ztc-bots/pelago-restart-check-contract'
import {
  dismissPelagoRestartCheckFinding,
  getCachedPelagoRestartCheckReport,
  getPelagoRestartCheckReport
} from '../../../bots/pelago-restart-check/pelago-restart-check-host-api'
import { defineMethod } from '../core'
import { assertHumanOwner } from './bots-caller-gates'

export const PELAGO_RESTART_CHECK_METHODS = [
  defineMethod({
    name: 'pelago.restartCheck.get',
    permission: 'workspace',
    params: PelagoRestartCheckGetParams,
    handler: async (params, context) => {
      assertHumanOwner(context, 'Only the human owner can read restart check findings.')
      if (params?.refresh) {
        return getPelagoRestartCheckReport(context.runtime, { refresh: true })
      }
      return (
        getCachedPelagoRestartCheckReport(context.runtime) ??
        emptyPelagoRestartCheckReport('pending', 0)
      )
    }
  }),

  defineMethod({
    name: 'pelago.restartCheck.dismiss',
    permission: 'workspace',
    params: PelagoRestartCheckDismissParams,
    handler: async (params, context) => {
      assertHumanOwner(context, 'Only the human owner can acknowledge restart check findings.')
      return dismissPelagoRestartCheckFinding(
        context.runtime,
        params.findingId,
        params.fingerprint
      )
    }
  })
] as const
