// What the owner sees before a task with open parts is stopped.
import { PelagoDelegationStopPreviewParams } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { MatterStopResult } from '../../../../shared/ztc-bots/pelago-matter-stop-contract'
import { defineMethod, InvalidArgumentError } from '../core'
import { assertHumanOwner } from './bots-caller-gates'

/** What the stops of one call reached, for its answer. */
export function collectStops(): { stops: MatterStopResult[]; onStopped: (result: MatterStopResult) => void } {
  const stops: MatterStopResult[] = []
  return { stops, onStopped: (result) => void stops.push(result) }
}

export const PELAGO_DELEGATION_STOP_METHODS = [
  defineMethod({
    name: 'bots.delegation.stopPreview',
    permission: 'workspace',
    params: PelagoDelegationStopPreviewParams,
    handler: async ({ delegationId }, context) => {
      assertHumanOwner(context, 'bots.delegation.stopPreview')
      try {
        return { preview: await context.runtime.pelagoOrg.supervisor.previewStop(delegationId) }
      } catch (error) {
        throw new InvalidArgumentError(error instanceof Error ? error.message : String(error))
      }
    }
  })
] as const
