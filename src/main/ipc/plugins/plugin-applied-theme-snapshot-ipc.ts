import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import {
  isAppliedPluginAppThemeSnapshotUpdate,
  type AppliedPluginAppThemeSnapshotMap
} from '../../../shared/plugins/appearance/applied-plugin-theme-snapshot'
import { isTrustedUIRenderer } from '../ui'
import {
  getDashboardPopoutWindow,
  isDashboardPopoutRenderer
} from '../../window/dashboard-popout-window'
import {
  getWorkspaceSpaceWindow,
  isWorkspaceSpaceWindowRenderer
} from '../../window/workspace-space-window'

export const PLUGIN_APPLIED_THEME_CHANGED_CHANNEL = 'plugins:appliedThemeChanged'
export const PLUGIN_GET_APPLIED_THEME_SNAPSHOT_SYNC_CHANNEL =
  'plugins:getAppliedAppThemeSnapshotSync'
export const PLUGIN_SET_APPLIED_THEME_SNAPSHOT_CHANNEL = 'plugins:setAppliedAppThemeSnapshot'

let appliedPluginAppThemeSnapshot: AppliedPluginAppThemeSnapshotMap = {}

export function resetAppliedPluginAppThemeSnapshotForTesting(): void {
  appliedPluginAppThemeSnapshot = {}
}

export function getAppliedPluginAppThemeSnapshot(): AppliedPluginAppThemeSnapshotMap {
  return { ...appliedPluginAppThemeSnapshot }
}

function isMainFrameEvent(
  event: Pick<IpcMainEvent | IpcMainInvokeEvent, 'sender' | 'senderFrame'>
): boolean {
  return event.senderFrame !== null && event.senderFrame === event.sender.mainFrame
}

function isAllowedSnapshotReader(event: Pick<IpcMainEvent, 'sender' | 'senderFrame'>): boolean {
  if (!isMainFrameEvent(event)) {
    return false
  }
  return (
    isTrustedUIRenderer(event.sender) ||
    isDashboardPopoutRenderer(event.sender) ||
    isWorkspaceSpaceWindowRenderer(event.sender)
  )
}

function isAllowedSnapshotWriter(
  event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>
): boolean {
  return isMainFrameEvent(event) && isTrustedUIRenderer(event.sender)
}

/** Keeps an in-memory snapshot of the main window's painted plugin app theme so isolated-partition
 *  companion windows (pop-out dashboard, Space) paint it synchronously on Frame 0 and live-update. */
export function registerPluginAppliedThemeSnapshotHandlers(): void {
  ipcMain.removeAllListeners(PLUGIN_GET_APPLIED_THEME_SNAPSHOT_SYNC_CHANNEL)
  ipcMain.on(PLUGIN_GET_APPLIED_THEME_SNAPSHOT_SYNC_CHANNEL, (event) => {
    event.returnValue = isAllowedSnapshotReader(event) ? { ...appliedPluginAppThemeSnapshot } : {}
  })

  ipcMain.removeHandler(PLUGIN_SET_APPLIED_THEME_SNAPSHOT_CHANNEL)
  ipcMain.handle(PLUGIN_SET_APPLIED_THEME_SNAPSHOT_CHANNEL, (event, rawUpdate: unknown) => {
    if (!isAllowedSnapshotWriter(event) || !isAppliedPluginAppThemeSnapshotUpdate(rawUpdate)) {
      return
    }
    const hadSlot = Object.hasOwn(appliedPluginAppThemeSnapshot, rawUpdate.slot)
    const previous = appliedPluginAppThemeSnapshot[rawUpdate.slot]
    if (hadSlot && JSON.stringify(previous) === JSON.stringify(rawUpdate.snapshot)) {
      return
    }
    const sanitizedSnapshot = rawUpdate.snapshot
      ? {
          id: rawUpdate.snapshot.id,
          revision: rawUpdate.snapshot.revision,
          base: rawUpdate.snapshot.base,
          tokens: Object.fromEntries(Object.entries(rawUpdate.snapshot.tokens))
        }
      : null
    appliedPluginAppThemeSnapshot = {
      ...appliedPluginAppThemeSnapshot,
      [rawUpdate.slot]: sanitizedSnapshot
    }
    const payload: AppliedPluginAppThemeSnapshotMap = { ...appliedPluginAppThemeSnapshot }
    for (const win of [getDashboardPopoutWindow(), getWorkspaceSpaceWindow()]) {
      if (
        win &&
        !win.isDestroyed() &&
        !win.webContents.isDestroyed() &&
        win.webContents.id !== event.sender.id
      ) {
        win.webContents.send(PLUGIN_APPLIED_THEME_CHANGED_CHANNEL, payload)
      }
    }
  })
}
