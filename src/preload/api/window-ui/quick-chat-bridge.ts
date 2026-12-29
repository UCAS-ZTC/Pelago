import { ipcRenderer } from 'electron'
import {
  QUICK_CHAT_CHANNELS,
  type QuickChatDispatchToMainPayload,
  type QuickChatDropKeptSecretsPayload,
  type QuickChatExpandPayload,
  type QuickChatKeepSecretsPayload,
  type QuickChatKeepSecretsResult,
  type QuickChatMainSyncPayload,
  type QuickChatSendPayload,
  type QuickChatShortcutStatus,
  type QuickChatStateSnapshot
} from '../../../shared/window-surfaces/quick-chat-types'

export type QuickChatBridgeApi = {
  toggle: () => Promise<boolean>
  open: () => Promise<void>
  hide: () => Promise<void>
  getShortcutStatus: () => Promise<QuickChatShortcutStatus>
  syncFromMain: (payload: QuickChatMainSyncPayload) => Promise<void>
  getState: () => Promise<QuickChatStateSnapshot>
  send: (payload: QuickChatSendPayload) => Promise<QuickChatStateSnapshot>
  setContextOptIn: (enabled: boolean) => Promise<QuickChatStateSnapshot>
  dismissContext: () => Promise<QuickChatStateSnapshot>
  keepSecrets: (payload: QuickChatKeepSecretsPayload) => Promise<QuickChatKeepSecretsResult>
  dropKeptSecrets: (payload: QuickChatDropKeptSecretsPayload) => Promise<{ dropped: number }>
  expand: (draft?: string) => Promise<void>
  close: () => Promise<void>
  onStateChanged: (callback: (snapshot: QuickChatStateSnapshot) => void) => () => void
  onDispatchToMain: (callback: (payload: QuickChatDispatchToMainPayload) => void) => () => void
  onExpandInMain: (callback: (payload: QuickChatExpandPayload) => void) => () => void
}

export const quickChatApi: QuickChatBridgeApi = {
  toggle: () => ipcRenderer.invoke(QUICK_CHAT_CHANNELS.toggle),
  open: () => ipcRenderer.invoke(QUICK_CHAT_CHANNELS.open),
  hide: () => ipcRenderer.invoke(QUICK_CHAT_CHANNELS.hide),
  getShortcutStatus: () => ipcRenderer.invoke(QUICK_CHAT_CHANNELS.getShortcutStatus),
  syncFromMain: (payload) => ipcRenderer.invoke(QUICK_CHAT_CHANNELS.syncFromMain, payload),
  getState: () => ipcRenderer.invoke(QUICK_CHAT_CHANNELS.getState),
  send: (payload) => ipcRenderer.invoke(QUICK_CHAT_CHANNELS.send, payload),
  setContextOptIn: (enabled) => ipcRenderer.invoke(QUICK_CHAT_CHANNELS.setContextOptIn, enabled),
  dismissContext: () => ipcRenderer.invoke(QUICK_CHAT_CHANNELS.dismissContext),
  keepSecrets: (payload) => ipcRenderer.invoke(QUICK_CHAT_CHANNELS.keepSecrets, payload),
  dropKeptSecrets: (payload) => ipcRenderer.invoke(QUICK_CHAT_CHANNELS.dropKeptSecrets, payload),
  expand: (draft) => ipcRenderer.invoke(QUICK_CHAT_CHANNELS.expand, draft),
  close: () => ipcRenderer.invoke(QUICK_CHAT_CHANNELS.close),
  onStateChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: QuickChatStateSnapshot): void =>
      callback(snapshot)
    ipcRenderer.on(QUICK_CHAT_CHANNELS.stateChanged, listener)
    return () => ipcRenderer.removeListener(QUICK_CHAT_CHANNELS.stateChanged, listener)
  },
  onDispatchToMain: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: QuickChatDispatchToMainPayload
    ): void => callback(payload)
    ipcRenderer.on(QUICK_CHAT_CHANNELS.dispatchToMain, listener)
    return () => ipcRenderer.removeListener(QUICK_CHAT_CHANNELS.dispatchToMain, listener)
  },
  onExpandInMain: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: QuickChatExpandPayload): void =>
      callback(payload)
    ipcRenderer.on(QUICK_CHAT_CHANNELS.expandInMain, listener)
    return () => ipcRenderer.removeListener(QUICK_CHAT_CHANNELS.expandInMain, listener)
  }
}
