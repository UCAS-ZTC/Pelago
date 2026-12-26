// Host-aware desktop owner RPC methods for Pelago SQLite Storage Diagnostics & one-click Reclaim Space.
import {
  PelagoStorageDiagnosticsParams,
  PelagoStorageReclaimParams,
  type PelagoStorageDiagnosticsSnapshot,
  type PelagoStorageReclaimResult
} from '../../../../shared/ztc-bots/pelago-storage-reclaim-contract'
import { botsRootFolder } from '../../../bots/bot-home'
import { getProfileUserDataPath } from '../../../orca-profiles/profile-storage-paths'
import { discoverPelagoSqliteDatabases } from '../../../sqlite/pelago-storage-discovery'
import { defineMethod } from '../core'
import { assertHostDesktopOwner } from './bots-caller-gates'

export const PELAGO_STORAGE_METHODS = [
  defineMethod({
    name: 'pelago.storage.diagnostics',
    permission: 'workspace',
    params: PelagoStorageDiagnosticsParams,
    handler: async (_params, context): Promise<PelagoStorageDiagnosticsSnapshot> => {
      assertHostDesktopOwner(
        context,
        'Only the desktop owner can inspect local Pelago storage diagnostics.'
      )
      const entries = await discoverPelagoSqliteDatabases({
        userDataPath: getProfileUserDataPath(),
        botsRoot: botsRootFolder()
      })
      return context.runtime.pelagoStorage.inspect(entries)
    }
  }),

  defineMethod({
    name: 'pelago.storage.reclaim',
    permission: 'host-admin',
    params: PelagoStorageReclaimParams,
    handler: async (_params, context): Promise<PelagoStorageReclaimResult> => {
      assertHostDesktopOwner(
        context,
        'Only the desktop owner can reclaim local Pelago SQLite disk space.'
      )
      const entries = await discoverPelagoSqliteDatabases({
        userDataPath: getProfileUserDataPath(),
        botsRoot: botsRootFolder()
      })
      return context.runtime.pelagoStorage.reclaim(entries)
    }
  })
] as const
