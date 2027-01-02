// Settings, Storage: where the company data lies and how its move went. For the owner at this computer.
import {
  PelagoDataMoveStatusParams,
  type PelagoDataMoveStatus
} from '../../../../shared/ztc-bots/pelago-data-move-contract'
import { pelagoDataMoveStatus } from '../../../data-move/data-move-settings'
import { defineMethod } from '../core'
import { assertHostDesktopOwner } from './bots-caller-gates'

export const PELAGO_DATA_MOVE_METHODS = [
  defineMethod({
    name: 'pelago.dataMove.status',
    permission: 'workspace',
    params: PelagoDataMoveStatusParams,
    handler: async (_params, context): Promise<PelagoDataMoveStatus> => {
      assertHostDesktopOwner(context, 'Only the desktop owner can see where the data lies.')
      return pelagoDataMoveStatus()
    }
  })
] as const
