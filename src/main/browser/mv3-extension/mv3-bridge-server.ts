// Pelago Browser MV3 bridge controller: manages pairing, extension RPC multiplexing,
// Sensitive-Action Human-Takeover enforcement, and Mobile Remote Browser screencast/input.
import { randomBytes } from 'node:crypto'
import type { WebSocket } from 'ws'
import { isValidChromeExtensionId } from '../../security/local-http-origin-guard'
import {
  evaluateMv3SensitiveAction,
  Mv3SensitiveActionGateStore
} from './mv3-sensitive-action-gate'
import { MV3_BRIDGE_WS_PATH, Mv3BridgeTransport } from './mv3-bridge-transport'
import {
  Mv3BridgeError,
  type Mv3BridgeStatus,
  type Mv3BrowserTabInfo,
  type Mv3PelagoTabGroupSummary,
  type Mv3RemoteInputEvent,
  type Mv3RemoteScreencastFrame,
  type Mv3SensitiveActionTakeover,
  type Mv3TakeoverDecision,
  type Mv3TargetInspection
} from './mv3-bridge-types'

export { MV3_BRIDGE_WS_PATH, Mv3BridgeError }
export const MV3_BRIDGE_DEFAULT_PORT = 23041
const REQUEST_TIMEOUT_MS = 20_000

export type Mv3BridgeServerOptions = {
  port?: number
  allowedExtensionIds?: readonly string[]
  extensionInstallPath?: string
}

type PendingExtensionCall = {
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export class PelagoMv3BrowserBridge {
  private readonly transport: Mv3BridgeTransport
  private activeSocket: WebSocket | null = null
  private authToken: string = randomBytes(32).toString('base64url')
  private readonly extensionInstallPath: string
  private readonly allowedExtensionIds = new Set<string>()
  private readonly pendingCalls = new Map<string, PendingExtensionCall>()
  private readonly screencastListeners = new Set<(frame: Mv3RemoteScreencastFrame) => void>()
  private readonly gateStore = new Mv3SensitiveActionGateStore()
  private nextCallSeq = 1
  private extensionId: string | null = null
  private extensionVersion: string | null = null
  private browserUserAgent: string | null = null
  private stoppedByUser = false
  private attachedTabs: number[] = []
  private pelagoGroups: Mv3PelagoTabGroupSummary[] = []

  constructor(options: Mv3BridgeServerOptions = {}) {
    this.extensionInstallPath = options.extensionInstallPath ?? 'extensions/pelago-browser-mv3'
    for (const id of options.allowedExtensionIds ?? []) {
      this.allowExtensionId(id)
    }
    this.transport = new Mv3BridgeTransport(options.port ?? MV3_BRIDGE_DEFAULT_PORT, {
      getAuthToken: () => this.authToken,
      getAllowedExtensionIds: () => [...this.allowedExtensionIds],
      getHealthPayload: () => ({ ok: true, connected: this.isConnected(), attachedTabs: this.attachedTabs.length }),
      onExtensionConnected: (ws, extId) => {
        if (this.activeSocket && this.activeSocket !== ws) {
          this.activeSocket.close(4002, 'Replaced')
        }
        this.activeSocket = ws
        this.extensionId = extId
        this.stoppedByUser = false
      },
      onExtensionDisconnected: (ws) => {
        if (this.activeSocket === ws) {
          this.activeSocket = null
          this.attachedTabs = []
        }
      },
      onHello: (version, userAgent) => {
        this.extensionVersion = version
        this.browserUserAgent = userAgent
      },
      onStatusUpdate: (update) => {
        this.attachedTabs = update.attachedTabs
        this.pelagoGroups = update.pelagoGroups
        if (typeof update.stoppedByUser === 'boolean') {
          this.stoppedByUser = update.stoppedByUser
        }
      },
      onUserStopped: () => {
        this.stoppedByUser = true
      },
      onScreencastFrame: (frame) => {
        for (const listener of this.screencastListeners) {
          listener(frame)
        }
      },
      onRpcReply: (id, result, errObj) => this.resolvePendingCall(id, result, errObj)
    })
  }

  private resolvePendingCall(id: string, result: unknown, errObj?: { code?: string; message?: string }): void {
    const pending = this.pendingCalls.get(id)
    if (!pending) {
      return
    }
    this.pendingCalls.delete(id)
    clearTimeout(pending.timer)
    if (errObj) {
      pending.reject(
        new Mv3BridgeError(
          typeof errObj.code === 'string' ? errObj.code : 'EXTENSION_ERROR',
          typeof errObj.message === 'string' ? errObj.message : 'Extension action failed.'
        )
      )
      return
    }
    pending.resolve(result)
  }

  getPort(): number | null {
    return this.transport.getPort()
  }

  getAuthToken(): string {
    return this.authToken
  }

  rotateToken(): string {
    this.authToken = randomBytes(32).toString('base64url')
    if (this.activeSocket) {
      this.activeSocket.close(4001, 'Token rotated')
      this.activeSocket = null
    }
    return this.authToken
  }

  allowExtensionId(extensionId: string): string {
    const normalized = extensionId.trim().toLowerCase()
    if (!isValidChromeExtensionId(normalized)) {
      throw new Mv3BridgeError(
        'INVALID_EXTENSION_ID',
        'Extension ID must be a 32-character lowercase Chrome/Edge ID (characters a-p).'
      )
    }
    this.allowedExtensionIds.add(normalized)
    return normalized
  }

  revokeExtensionId(extensionId: string): boolean {
    const normalized = extensionId.trim().toLowerCase()
    const removed = this.allowedExtensionIds.delete(normalized)
    if (removed && this.extensionId === normalized && this.activeSocket) {
      this.activeSocket.close(4003, 'Extension revoked')
      this.activeSocket = null
    }
    return removed
  }

  getAllowedExtensionIds(): string[] {
    return [...this.allowedExtensionIds].sort()
  }

  async start(): Promise<{ port: number; token: string }> {
    const port = await this.transport.start()
    return { port, token: this.authToken }
  }

  async stopServer(): Promise<void> {
    for (const [id, pending] of this.pendingCalls) {
      clearTimeout(pending.timer)
      pending.reject(new Mv3BridgeError('BRIDGE_STOPPED', 'Pelago MV3 browser bridge stopped.'))
      this.pendingCalls.delete(id)
    }
    this.activeSocket?.terminate()
    this.activeSocket = null
    await this.transport.stop()
  }

  isConnected(): boolean {
    return this.activeSocket !== null && this.activeSocket.readyState === 1
  }

  getStatus(includeToken = false): Mv3BridgeStatus {
    return {
      running: this.transport.isRunning(),
      port: this.transport.getPort(),
      connected: this.isConnected(),
      stoppedByUser: this.stoppedByUser,
      extensionId: this.extensionId,
      extensionVersion: this.extensionVersion,
      browserUserAgent: this.browserUserAgent,
      allowedExtensionIds: this.getAllowedExtensionIds(),
      pairingTokenPreview: `${this.authToken.slice(0, 6)}...${this.authToken.slice(-4)}`,
      ...(includeToken ? { pairingToken: this.authToken } : {}),
      attachedTabs: [...this.attachedTabs],
      pelagoGroups: [...this.pelagoGroups],
      pendingTakeovers: this.gateStore.listPending(),
      extensionInstallPath: this.extensionInstallPath
    }
  }

  onScreencastFrame(listener: (frame: Mv3RemoteScreencastFrame) => void): () => void {
    this.screencastListeners.add(listener)
    return () => {
      this.screencastListeners.delete(listener)
    }
  }

  resolveTakeover(takeoverId: string, decision: Mv3TakeoverDecision): Mv3SensitiveActionTakeover | null {
    return this.gateStore.resolve(takeoverId, decision)
  }

  async requestExtension<T = unknown>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = REQUEST_TIMEOUT_MS
  ): Promise<T> {
    if (!this.isConnected() || !this.activeSocket) {
      throw new Mv3BridgeError(
        'EXTENSION_NOT_CONNECTED',
        'Pelago Browser MV3 extension is not connected. Load extensions/pelago-browser-mv3 in Chrome or Edge and pair it in Settings > Browser.'
      )
    }
    const id = `mv3_${this.nextCallSeq++}`
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingCalls.delete(id)
        reject(new Mv3BridgeError('EXTENSION_TIMEOUT', `Extension request ${method} timed out.`))
      }, timeoutMs)
      this.pendingCalls.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
      this.activeSocket!.send(JSON.stringify({ id, method, params }))
    })
  }

  async enforceSensitiveActionGate(
    action: 'click' | 'type' | 'submit',
    session: string,
    args: {
      tab?: number | string
      ref?: string
      x?: number
      y?: number
      useActiveElement?: boolean
      strictPelagoTab?: boolean
    }
  ): Promise<void> {
    const inspection = await this.requestExtension<Mv3TargetInspection>('agent.action', {
      action: 'inspectTarget',
      session,
      args
    })
    const verdict = evaluateMv3SensitiveAction(action, inspection)
    if (!verdict.sensitive) {
      return
    }
    if (verdict.category !== 'captcha' && this.gateStore.consumeApprovedOnce(inspection.tabId, action, args.ref)) {
      return
    }
    const takeover = this.gateStore.recordPending({
      category: verdict.category,
      reason: verdict.reason,
      action,
      tabId: inspection.tabId,
      ref: args.ref,
      url: inspection.url ?? ''
    })
    throw new Mv3BridgeError(
      'HUMAN_TAKEOVER_REQUIRED',
      `[HUMAN_TAKEOVER_REQUIRED:${verdict.category}] ${verdict.reason} (takeoverId=${takeover.id})`,
      takeover
    )
  }

  listTabs(session?: string): Promise<Mv3BrowserTabInfo[]> {
    return this.requestExtension<Mv3BrowserTabInfo[]>('tabs.list', session ? { session } : {})
  }

  openTab(url: string, session = 'default'): Promise<{ tabId: number; url: string; title: string; active: boolean }> {
    return this.requestExtension('agent.action', { action: 'open', session, args: { url } })
  }

  snapshot(args: { tab?: number | string; interactive?: boolean; ref?: string; maxChars?: number; session?: string }) {
    return this.requestExtension('agent.action', { action: 'snapshot', session: args.session ?? 'default', args })
  }

  async click(args: { ref: string; tab?: number | string; double?: boolean; button?: 'left' | 'right' | 'middle'; session?: string }) {
    const session = args.session ?? 'default'
    await this.enforceSensitiveActionGate('click', session, { tab: args.tab, ref: args.ref })
    return this.requestExtension('agent.action', { action: 'click', session, args })
  }

  async type(args: { ref: string; text: string; tab?: number | string; clear?: boolean; submit?: boolean; session?: string }) {
    const session = args.session ?? 'default'
    await this.enforceSensitiveActionGate(args.submit ? 'submit' : 'type', session, { tab: args.tab, ref: args.ref })
    return this.requestExtension('agent.action', { action: 'type', session, args })
  }

  scroll(args: { direction?: 'down' | 'up' | 'top' | 'bottom'; pixels?: number; ref?: string; tab?: number | string; session?: string }) {
    return this.requestExtension('agent.action', { action: 'scroll', session: args.session ?? 'default', args })
  }

  screenshot(args: { tab?: number | string; format?: 'png' | 'jpeg'; fullPage?: boolean; ref?: string; session?: string }) {
    return this.requestExtension('agent.action', { action: 'screenshot', session: args.session ?? 'default', args })
  }

  async stopAutomation(tabId?: number): Promise<{ stopped: boolean; tabIds: number[] }> {
    this.stoppedByUser = true
    if (!this.isConnected()) {
      return { stopped: true, tabIds: tabId !== undefined ? [tabId] : [] }
    }
    return this.requestExtension('stop', tabId !== undefined ? { tabId } : {})
  }

  async startRemoteScreencast(tabId: number, opts: { format?: 'png' | 'jpeg'; quality?: number; maxWidth?: number; maxHeight?: number } = {}) {
    await this.enforceSensitiveActionGate('click', 'remote', { tab: tabId, useActiveElement: true, strictPelagoTab: true })
    return this.requestExtension('remote.screencastStart', { tabId, ...opts })
  }

  stopRemoteScreencast(tabId: number) {
    return this.requestExtension('remote.screencastStop', { tabId })
  }

  async dispatchRemoteInput(tabId: number, input: Mv3RemoteInputEvent) {
    const action = input.kind === 'key' && input.key === 'Enter' ? 'submit' : input.kind === 'text' || input.kind === 'key' ? 'type' : 'click'
    await this.enforceSensitiveActionGate(action, 'remote', {
      tab: tabId, strictPelagoTab: true,
      ...(input.kind === 'text' || input.kind === 'key' ? { useActiveElement: true } : { x: input.x, y: input.y })
    })
    return this.requestExtension('remote.input', { tabId, ...input })
  }
}
