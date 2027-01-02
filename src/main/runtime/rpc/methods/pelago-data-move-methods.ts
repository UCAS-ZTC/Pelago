// Settings, Storage: where the company data lies, how its move went, the backup and the way back. For
// the owner at this computer only.
import {
  PelagoDataMoveDeleteOldParams,
  PelagoDataMovePrepareEarlierParams,
  PelagoDataMoveStatusParams,
  PelagoDataMoveTakeOverParams,
  type PelagoDataMoveDeleted,
  type PelagoDataMoveStatus,
  type PelagoDataMoveTaken
} from '../../../../shared/ztc-bots/pelago-data-move-contract'
import {
  deleteOldFoldersNow,
  pelagoDataMoveStatus,
  prepareEarlierVersion,
  takeOverFromOldFolder
} from '../../../data-move/data-move-settings'
import { defineMethod } from '../core'
import { assertHostDesktopOwner } from './bots-caller-gates'

const ONLY_OWNER = 'Only the desktop owner can see or change where the data lies.'

export const PELAGO_DATA_MOVE_METHODS = [
  defineMethod({
    name: 'pelago.dataMove.status',
    permission: 'workspace',
    params: PelagoDataMoveStatusParams,
    handler: async (_params, context): Promise<PelagoDataMoveStatus> => {
      assertHostDesktopOwner(context, ONLY_OWNER)
      return pelagoDataMoveStatus()
    }
  }),
  defineMethod({
    name: 'pelago.dataMove.takeOver',
    permission: 'host-admin',
    params: PelagoDataMoveTakeOverParams,
    handler: async ({ path }, context): Promise<PelagoDataMoveTaken> => {
      assertHostDesktopOwner(context, ONLY_OWNER)
      return takeOverFromOldFolder(path)
    }
  }),
  defineMethod({
    name: 'pelago.dataMove.deleteOld',
    permission: 'host-admin',
    params: PelagoDataMoveDeleteOldParams,
    handler: async ({ forGood }, context): Promise<PelagoDataMoveDeleted> => {
      assertHostDesktopOwner(context, ONLY_OWNER)
      return deleteOldFoldersNow(forGood)
    }
  }),
  defineMethod({
    name: 'pelago.dataMove.prepareEarlier',
    permission: 'host-admin',
    params: PelagoDataMovePrepareEarlierParams,
    handler: async (_params, context): Promise<{ ok: true }> => {
      assertHostDesktopOwner(context, ONLY_OWNER)
      await prepareEarlierVersion()
      return { ok: true }
    }
  })
] as const
