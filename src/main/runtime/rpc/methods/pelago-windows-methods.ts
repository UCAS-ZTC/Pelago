// Host-aware desktop owner RPC methods for Windows Explorer context menu integration (HKCU-only).
import {
  PelagoWindowsExplorerContextMenuSetEnabledParams,
  PelagoWindowsExplorerContextMenuStatusParams,
  type PelagoWindowsExplorerContextMenuStatus
} from '../../../../shared/ztc-bots/pelago-windows-explorer-context-menu-contract'
import {
  getWindowsExplorerContextMenuStatus,
  setWindowsExplorerContextMenuEnabled
} from '../../../windows/windows-explorer-context-menu'
import { defineMethod } from '../core'
import { assertHostDesktopOwner } from './bots-caller-gates'

export const PELAGO_WINDOWS_METHODS = [
  defineMethod({
    name: 'pelago.windows.explorerContextMenu.status',
    permission: 'workspace',
    params: PelagoWindowsExplorerContextMenuStatusParams,
    handler: async (_params, context): Promise<PelagoWindowsExplorerContextMenuStatus> => {
      assertHostDesktopOwner(
        context,
        'Only the desktop owner can inspect Windows Explorer integration status.'
      )
      return getWindowsExplorerContextMenuStatus()
    }
  }),

  defineMethod({
    name: 'pelago.windows.explorerContextMenu.setEnabled',
    permission: 'host-admin',
    params: PelagoWindowsExplorerContextMenuSetEnabledParams,
    handler: async (params, context): Promise<PelagoWindowsExplorerContextMenuStatus> => {
      assertHostDesktopOwner(
        context,
        'Only the desktop owner can update Windows Explorer folder context menu integration.'
      )
      return setWindowsExplorerContextMenuEnabled(params.enabled, { locale: params.locale })
    }
  })
] as const
