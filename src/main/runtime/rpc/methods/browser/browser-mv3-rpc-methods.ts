// RPC methods for Pelago Browser MV3 extension bridge & Mobile Remote Browser control.
import { defineMethod, defineStreamingMethod, InvalidArgumentError, type RpcContext } from '../../core'
import { getContextBotCliAuth } from '../../server/bot-cli-auth-tokens'
import { assertHostDesktopOwner, assertHumanOwner } from '../bots-caller-gates'
import { botOfCaller } from '../../../../bots/bot-of-caller'
import { botTurnFor } from '../../../../bots/bot-turn-for'
import {
  BrowserMv3AllowExtensionParams,
  BrowserMv3ClickParams,
  BrowserMv3OpenParams,
  BrowserMv3RemoteInputParams,
  BrowserMv3RemoteScreencastParams,
  BrowserMv3RemoteScreencastStartParams,
  BrowserMv3RemoteScreencastStopParams,
  BrowserMv3ResolveTakeoverParams,
  BrowserMv3RotateTokenParams,
  BrowserMv3ScreenshotParams,
  BrowserMv3ScrollParams,
  BrowserMv3SnapshotParams,
  BrowserMv3StatusParams,
  BrowserMv3StopParams,
  BrowserMv3TabsParams,
  BrowserMv3TypeParams
} from '../../../../../shared/rpc-contract/browser/browser-mv3-params'
import {
  ensurePelagoMv3BrowserBridgeStarted,
  persistMv3AllowedExtensionIds
} from '../../../../browser/mv3-extension/mv3-bridge-service'
import { Mv3BridgeError } from '../../../../browser/mv3-extension/mv3-bridge-server'
import { BrowserError } from '../../../../browser/browser-error'

const OWNER_PAIRING_REFUSAL = 'Only the desktop owner can manage Pelago Browser pairing tokens or allowlists.'

async function assertBrowserMv3BotCallerAuthorized(context: RpcContext): Promise<void> {
  const botCliAuth = getContextBotCliAuth(context)
  if (botCliAuth === null) {
    return
  }
  if (botCliAuth.kind !== 'session') {
    throw new InvalidArgumentError(
      'Browser actions require a verified per-session company employee identity.'
    )
  }
  const callerBot = botOfCaller(context.runtime, botCliAuth.sessionId, context.pairedDeviceId)
  if (!callerBot || callerBot.paused) {
    throw new InvalidArgumentError('Browser actions require an active company employee session.')
  }
  const turnFor = await botTurnFor(context.runtime, botCliAuth.sessionId, {
    verifiedSessionId: botCliAuth.sessionId
  })
  if (turnFor !== 'owner') {
    throw new InvalidArgumentError(
      'Browser actions are refused during externally triggered employee turns.'
    )
  }
}

async function runBridgeCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof Mv3BridgeError) {
      throw new BrowserError('browser_error', err.message, {
        mv3Code: err.code,
        ...(err.takeover ? { takeover: err.takeover } : {})
      })
    }
    throw err
  }
}

export const BROWSER_MV3_METHODS = [
  defineMethod({
    name: 'browser.mv3.status',
    permission: 'workspace',
    params: BrowserMv3StatusParams,
    handler: async (params, context) => {
      const bridge = await ensurePelagoMv3BrowserBridgeStarted()
      let includeToken = false
      if (params.includeToken === true) {
        assertHostDesktopOwner(context, OWNER_PAIRING_REFUSAL)
        includeToken = true
      }
      return bridge.getStatus(includeToken)
    }
  }),
  defineMethod({
    name: 'browser.mv3.tabs',
    permission: 'workspace',
    params: BrowserMv3TabsParams,
    handler: async (params, context) => {
      await assertBrowserMv3BotCallerAuthorized(context)
      return runBridgeCall(async () => {
        const bridge = await ensurePelagoMv3BrowserBridgeStarted()
        const tabs = await bridge.listTabs(params.session)
        return { tabs }
      })
    }
  }),
  defineMethod({
    name: 'browser.mv3.open',
    permission: 'workspace',
    params: BrowserMv3OpenParams,
    handler: async (params, context) => {
      await assertBrowserMv3BotCallerAuthorized(context)
      return runBridgeCall(async () => {
        const bridge = await ensurePelagoMv3BrowserBridgeStarted()
        return bridge.openTab(params.url, params.session)
      })
    }
  }),
  defineMethod({
    name: 'browser.mv3.snapshot',
    permission: 'workspace',
    params: BrowserMv3SnapshotParams,
    handler: async (params, context) => {
      await assertBrowserMv3BotCallerAuthorized(context)
      return runBridgeCall(async () => {
        const bridge = await ensurePelagoMv3BrowserBridgeStarted()
        return bridge.snapshot(params)
      })
    }
  }),
  defineMethod({
    name: 'browser.mv3.click',
    permission: 'workspace',
    params: BrowserMv3ClickParams,
    handler: async (params, context) => {
      await assertBrowserMv3BotCallerAuthorized(context)
      return runBridgeCall(async () => {
        const bridge = await ensurePelagoMv3BrowserBridgeStarted()
        return bridge.click(params)
      })
    }
  }),
  defineMethod({
    name: 'browser.mv3.type',
    permission: 'workspace',
    params: BrowserMv3TypeParams,
    handler: async (params, context) => {
      await assertBrowserMv3BotCallerAuthorized(context)
      return runBridgeCall(async () => {
        const bridge = await ensurePelagoMv3BrowserBridgeStarted()
        return bridge.type(params)
      })
    }
  }),
  defineMethod({
    name: 'browser.mv3.scroll',
    permission: 'workspace',
    params: BrowserMv3ScrollParams,
    handler: async (params, context) => {
      await assertBrowserMv3BotCallerAuthorized(context)
      return runBridgeCall(async () => {
        const bridge = await ensurePelagoMv3BrowserBridgeStarted()
        return bridge.scroll(params)
      })
    }
  }),
  defineMethod({
    name: 'browser.mv3.screenshot',
    permission: 'workspace',
    params: BrowserMv3ScreenshotParams,
    handler: async (params, context) => {
      await assertBrowserMv3BotCallerAuthorized(context)
      return runBridgeCall(async () => {
        const bridge = await ensurePelagoMv3BrowserBridgeStarted()
        return bridge.screenshot(params)
      })
    }
  }),
  defineMethod({
    name: 'browser.mv3.stop',
    permission: 'workspace',
    params: BrowserMv3StopParams,
    handler: async (params, context) => {
      await assertBrowserMv3BotCallerAuthorized(context)
      return runBridgeCall(async () => {
        const bridge = await ensurePelagoMv3BrowserBridgeStarted()
        return bridge.stopAutomation(params.tabId)
      })
    }
  }),
  defineMethod({
    name: 'browser.mv3.allowExtension',
    permission: 'workspace',
    params: BrowserMv3AllowExtensionParams,
    handler: async (params, context) => {
      assertHostDesktopOwner(context, OWNER_PAIRING_REFUSAL)
      const bridge = await ensurePelagoMv3BrowserBridgeStarted()
      if (params.action === 'revoke') {
        bridge.revokeExtensionId(params.extensionId)
      } else {
        bridge.allowExtensionId(params.extensionId)
      }
      const allowedExtensionIds = bridge.getAllowedExtensionIds()
      await persistMv3AllowedExtensionIds(allowedExtensionIds)
      return { ok: true, allowedExtensionIds }
    }
  }),
  defineMethod({
    name: 'browser.mv3.rotateToken',
    permission: 'workspace',
    params: BrowserMv3RotateTokenParams,
    handler: async (_params, context) => {
      assertHostDesktopOwner(context, OWNER_PAIRING_REFUSAL)
      const bridge = await ensurePelagoMv3BrowserBridgeStarted()
      const pairingToken = bridge.rotateToken()
      return { ok: true, pairingToken, status: bridge.getStatus(true) }
    }
  }),
  defineMethod({
    name: 'browser.mv3.resolveTakeover',
    permission: 'workspace',
    params: BrowserMv3ResolveTakeoverParams,
    handler: async (params, context) => {
      assertHumanOwner(
        context,
        'Only the desktop or mobile owner can resolve Pelago Browser takeover requests.'
      )
      const bridge = await ensurePelagoMv3BrowserBridgeStarted()
      const resolved = bridge.resolveTakeover(params.takeoverId, params.decision)
      if (!resolved) {
        throw new InvalidArgumentError(`Unknown takeover request: ${params.takeoverId}`)
      }
      return { ok: true, takeover: resolved }
    }
  }),
  defineStreamingMethod({
    name: 'browser.mv3.remote.screencast',
    permission: 'workspace',
    params: BrowserMv3RemoteScreencastParams,
    handler: async (params, context, emit) =>
      runBridgeCall(async () => {
        const bridge = await ensurePelagoMv3BrowserBridgeStarted()
        const { tabId, ...opts } = params
        const unsub = bridge.onScreencastFrame((frame) => {
          if (frame.tabId === tabId) {
            emit({ type: 'frame', frame })
          }
        })
        try {
          await bridge.startRemoteScreencast(tabId, opts)
          emit({ type: 'started', tabId })
          await new Promise<void>((resolve) => {
            const signal = context.signal
            if (!signal || signal.aborted) {
              resolve()
              return
            }
            signal.addEventListener('abort', () => resolve(), { once: true })
          })
        } finally {
          unsub()
          await bridge.stopRemoteScreencast(tabId).catch(() => undefined)
        }
      })
  }),
  defineMethod({
    name: 'browser.mv3.remote.screencastStart',
    permission: 'workspace',
    params: BrowserMv3RemoteScreencastStartParams,
    handler: async (params) =>
      runBridgeCall(async () => {
        const bridge = await ensurePelagoMv3BrowserBridgeStarted()
        const { tabId, ...opts } = params
        return bridge.startRemoteScreencast(tabId, opts)
      })
  }),
  defineMethod({
    name: 'browser.mv3.remote.screencastStop',
    permission: 'workspace',
    params: BrowserMv3RemoteScreencastStopParams,
    handler: async (params) =>
      runBridgeCall(async () => {
        const bridge = await ensurePelagoMv3BrowserBridgeStarted()
        return bridge.stopRemoteScreencast(params.tabId)
      })
  }),
  defineMethod({
    name: 'browser.mv3.remote.input',
    permission: 'workspace',
    params: BrowserMv3RemoteInputParams,
    handler: async (params) =>
      runBridgeCall(async () => {
        const bridge = await ensurePelagoMv3BrowserBridgeStarted()
        const { tabId, ...input } = params
        return bridge.dispatchRemoteInput(tabId, input)
      })
  })
] as const
