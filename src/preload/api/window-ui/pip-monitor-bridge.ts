import { ipcRenderer } from 'electron'
import {
  PIP_CHANNELS,
  type PipActionResult,
  type PipMonitorItem,
  type PipMonitorUpsertInput,
  type PipMonitorWindowSnapshot
} from '../../../shared/window-surfaces/pip-monitor-types'

export type PipMonitorBridgeApi = {
  list: () => Promise<PipMonitorItem[]>
  upsert: (input: PipMonitorUpsertInput) => Promise<PipMonitorItem | null>
  remove: (id: string) => Promise<boolean>
  disposeAll: () => Promise<void>
  getSnapshot: (id?: string) => Promise<PipMonitorWindowSnapshot | null>
  emergencyStop: (id?: string) => Promise<PipActionResult>
  takeover: (id?: string) => Promise<PipActionResult>
  dismiss: (id?: string) => Promise<PipActionResult>
  onSnapshotChanged: (callback: (snapshot: PipMonitorWindowSnapshot) => void) => () => void
  onStackChanged: (callback: (items: PipMonitorItem[]) => void) => () => void
}

export const pipMonitorApi: PipMonitorBridgeApi = {
  list: () => ipcRenderer.invoke(PIP_CHANNELS.list),
  upsert: (input) => ipcRenderer.invoke(PIP_CHANNELS.upsert, input),
  remove: (id) => ipcRenderer.invoke(PIP_CHANNELS.remove, id),
  disposeAll: () => ipcRenderer.invoke(PIP_CHANNELS.disposeAll),
  getSnapshot: (id) => ipcRenderer.invoke(PIP_CHANNELS.getSnapshot, id),
  emergencyStop: (id) => ipcRenderer.invoke(PIP_CHANNELS.emergencyStop, id),
  takeover: (id) => ipcRenderer.invoke(PIP_CHANNELS.takeover, id),
  dismiss: (id) => ipcRenderer.invoke(PIP_CHANNELS.dismiss, id),
  onSnapshotChanged: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      snapshot: PipMonitorWindowSnapshot
    ): void => callback(snapshot)
    ipcRenderer.on(PIP_CHANNELS.snapshotChanged, listener)
    return () => ipcRenderer.removeListener(PIP_CHANNELS.snapshotChanged, listener)
  },
  onStackChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, items: PipMonitorItem[]): void =>
      callback(items)
    ipcRenderer.on(PIP_CHANNELS.stackChanged, listener)
    return () => ipcRenderer.removeListener(PIP_CHANNELS.stackChanged, listener)
  }
}
