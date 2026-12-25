import { getPtyIpc } from '../pty-host-bindings'
import { createTrustedPtyIpcRegistrar } from './trusted-pty-ipc'
import {
  getTerminalViewerColors,
  seedTerminalViewerColors,
  setTerminalViewAttributes,
  setTerminalViewerColorsListener
} from '../../../runtime/terminal/view/terminal-view-attribute-store'
import { validateTerminalViewAttributes } from '../../../../shared/terminal/protocol/queries/terminal-view-attributes'
import { resolveConfiguredTerminalColors } from '../../../../shared/terminal-themes/terminal-theme-selection'
import { publishColorQueryReplyColors } from '../provider/registry'
import type { PtyIpcSession } from '../session'

export function installTerminalViewAttributesIpc(
  session: Pick<PtyIpcSession, 'getSettings' | 'options' | 'mainWindow'>
): void {
  setTerminalViewerColorsListener(publishColorQueryReplyColors)
  const settings = session.getSettings?.()
  // Answer with saved theme before any viewer push, including headless hosts that may never get one.
  if (settings) {
    seedTerminalViewerColors(
      resolveConfiguredTerminalColors(settings, session.options?.systemPrefersDark?.() ?? true)
    )
  }
  const current = getTerminalViewerColors()
  if (current) {
    publishColorQueryReplyColors(current)
  }
  const ipcSurface = getPtyIpc()
  ipcSurface.removeAllListeners('pty:terminalViewAttributes')
  createTrustedPtyIpcRegistrar(ipcSurface, session.mainWindow).on(
    'pty:terminalViewAttributes',
    'main-only',
    (_event, args: unknown) => {
      // Malformed palettes would give TUIs incorrect color replies.
      const attributes = validateTerminalViewAttributes(args)
      if (attributes) {
        setTerminalViewAttributes(attributes)
      }
    }
  )
}
