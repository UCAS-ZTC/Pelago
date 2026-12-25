import { ipcMain } from 'electron'
import type * as NativeChatIpc from './native-chat'
import { registerLazyIpcHandleGroup } from './lazy-ipc-handle-group'
import { createTrustedIpcRegistrar } from './renderer-requests/main-renderer-sender-trust'

const NATIVE_CHAT_HANDLE_CHANNELS = [
  'nativeChat:readSession',
  'nativeChat:conversationNameFailureOutput'
] as const

export function registerLazyNativeChatHandlers(): void {
  let loadedModule: Promise<typeof NativeChatIpc> | null = null
  const loadModule = (): Promise<typeof NativeChatIpc> => {
    if (!loadedModule) {
      loadedModule = import('./native-chat').catch((error: unknown) => {
        loadedModule = null
        throw error
      })
    }
    return loadedModule
  }

  registerLazyIpcHandleGroup(NATIVE_CHAT_HANDLE_CHANNELS, async (ipc) => {
    const mod = await loadModule()
    mod.registerNativeChatHandleChannels(ipc)
  })

  const trustedIpc = createTrustedIpcRegistrar(ipcMain)
  trustedIpc.on(
    'nativeChat:subscribe',
    'main-only',
    (event, args: NativeChatIpc.NativeChatSubscribeArgs) => {
      void loadModule()
        .then((mod) => {
          mod.handleNativeChatSubscribeEvent(event, args)
        })
        .catch(() => undefined)
    }
  )

  trustedIpc.on(
    'nativeChat:unsubscribe',
    'main-only',
    (event, args: { subscriptionId: string }) => {
      if (!loadedModule) {
        return
      }
      const senderId = event.sender.id
      void loadedModule
        .then((mod) => {
          mod.teardownSubscription(senderId, args.subscriptionId)
        })
        .catch(() => undefined)
    }
  )
}
