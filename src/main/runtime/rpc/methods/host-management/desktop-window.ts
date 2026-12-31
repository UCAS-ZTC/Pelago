import {
  assertComputerUseCallerAuthorized,
  assertLocalComputerUseEnabled
} from '../../../../computer/computer-team-policy'
import { defineMethod, type RpcContext } from '../../core'
import { getContextBotCliAuth } from '../../server/bot-cli-auth-tokens'
import { requestBackgroundWindowOpen } from '../../../../window/activation/background-window-open'

function readSettingsForDesktopWindow(ctx: RpcContext): unknown {
  try {
    return typeof ctx.runtime?.requireStore === 'function'
      ? ctx.runtime.requireStore().getSettings?.()
      : undefined
  } catch {
    return undefined
  }
}

export const DESKTOP_WINDOW_METHODS = [
  // `orca open` asks the running app instead of relaunching it, which would hand it the foreground.
  defineMethod({
    name: 'desktop.openWindowInBackground',
    permission: 'desktop-control',
    params: null,
    handler: async (_params, ctx) => {
      if (getContextBotCliAuth(ctx) !== null || ctx.callerScope?.kind === 'bot-cli') {
        assertComputerUseCallerAuthorized(ctx)
        assertLocalComputerUseEnabled(readSettingsForDesktopWindow(ctx))
      }
      return { requested: requestBackgroundWindowOpen() }
    }
  })
]
