import { ipcMain, shell } from 'electron'
import type { KeybindingActionId, KeybindingFileSnapshot } from '../../shared/keybindings/types'
import type { KeybindingService } from '../keybindings/keybinding-service'
import { broadcastKeybindingsChanged } from '../keybindings/keybindings-broadcast'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { createTrustedIpcRegistrar } from './renderer-requests/main-renderer-sender-trust'

export function registerKeybindingHandlers(
  service: KeybindingService,
  onChanged?: () => void,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  // Every handler that commits a snapshot publishes it to all windows and plugins, before any
  // shell work that could fail, so no reader keeps an older map or predicate.
  const publish = (snapshot: KeybindingFileSnapshot): KeybindingFileSnapshot => {
    broadcastKeybindingsChanged(snapshot)
    onChanged?.()
    return snapshot
  }

  const trustedIpc = createTrustedIpcRegistrar(ipc)

  trustedIpc.handle('keybindings:get', 'all-trusted-ui', () => service.getSnapshot())

  trustedIpc.handle('keybindings:ensureFile', 'main-only', () => publish(service.ensureFile()))

  trustedIpc.handle(
    'keybindings:setAction',
    'main-only',
    (_event, args: { actionId: KeybindingActionId; bindings: string[] | null }) =>
      publish(service.setActionBindings(args.actionId, args.bindings))
  )

  trustedIpc.handle('keybindings:reload', 'main-only', () => publish(service.reload()))

  trustedIpc.handle('keybindings:openFile', 'main-only', async () => {
    const snapshot = publish(service.ensureFile())
    const error = await shell.openPath(snapshot.path)
    if (error) {
      throw new Error(error)
    }
    return snapshot
  })

  trustedIpc.handle('keybindings:revealFile', 'main-only', () => {
    const snapshot = publish(service.ensureFile())
    shell.showItemInFolder(snapshot.path)
    return snapshot
  })
}
