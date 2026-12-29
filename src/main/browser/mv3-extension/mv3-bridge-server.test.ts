import http from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { MV3_BRIDGE_WS_PATH, Mv3BridgeError, PelagoMv3BrowserBridge } from './mv3-bridge-server'
import { ensurePelagoMv3BrowserBridgeStarted, getPelagoMv3BrowserBridgeIfStarted, stopPelagoMv3BrowserBridge } from './mv3-bridge-service'
import { evaluateMv3SensitiveAction } from './mv3-sensitive-action-gate'
import type { Mv3RemoteScreencastFrame, Mv3TargetInspection } from './mv3-bridge-types'
import { assertTeamAllowsBrowserRpc, setAgentBrowserUseEnabledResolver } from '../browser-team-policy'
import { BROWSER_MV3_METHODS } from '../../runtime/rpc/methods/browser/browser-mv3-rpc-methods'
import { DEFAULT_LAZY_RPC_METHOD_GROUPS } from '../../runtime/rpc/methods/lazy-rpc-method-groups'
import { LAZY_BROWSER_RPC_METHOD_GROUPS } from '../../runtime/rpc/methods/lazy-browser-rpc-method-groups'

const ALLOWED_EXT_ID = 'abcdefghijklmnopabcdefghijklmnop'
const UNLISTED_EXT_ID = 'ponmlkjihgfedcbaponmlkjihgfedcba'

function rawHttpGet(options: {
  port: number
  path: string
  headers: Record<string, string>
}): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: options.port, method: 'GET', path: options.path, headers: options.headers },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () =>
          resolve({ statusCode: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
        )
      }
    )
    req.on('error', reject)
    req.end()
  })
}

function dialWs(options: {
  port: number
  path: string
  headers?: Record<string, string>
}): Promise<{ ok: true; ws: WebSocket } | { ok: false; statusCode: number }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${options.port}${options.path}`, {
      headers: options.headers
    })
    let done = false
    const finish = (val: { ok: true; ws: WebSocket } | { ok: false; statusCode: number }) => {
      if (done) {
        return
      }
      done = true
      resolve(val)
    }
    ws.once('open', () => finish({ ok: true, ws }))
    ws.once('unexpected-response', (_req, res) => {
      res.resume()
      finish({ ok: false, statusCode: res.statusCode ?? 0 })
    })
    ws.once('error', (err) => {
      if (!done) {
        done = true
        reject(err)
      }
    })
  })
}

describe('PelagoMv3BrowserBridge Zero-Trust Origin+Host+Token security & Sensitive-Action Gate', () => {
  const bridges: PelagoMv3BrowserBridge[] = []
  const sockets: WebSocket[] = []

  afterEach(async () => {
    for (const ws of sockets.splice(0)) {
      ws.terminate()
    }
    for (const bridge of bridges.splice(0)) {
      await bridge.stopServer()
    }
  })

  it('rejects DNS-rebinding Host, non-allowlisted Origins, and missing/invalid tokens with 403/401', async () => {
    const bridge = new PelagoMv3BrowserBridge({ port: 0, allowedExtensionIds: [ALLOWED_EXT_ID] })
    bridges.push(bridge)
    const { port, token } = await bridge.start()

    // 1. DNS rebinding Host header -> 403
    const rebindRes = await rawHttpGet({
      port,
      path: `/health?token=${encodeURIComponent(token)}`,
      headers: { Host: `attacker.example:${port}`, Origin: `chrome-extension://${ALLOWED_EXT_ID}` }
    })
    expect(rebindRes.statusCode).toBe(403)

    // 2. Wrong Host port -> 403
    const wrongPortRes = await rawHttpGet({
      port,
      path: `/health?token=${encodeURIComponent(token)}`,
      headers: { Host: '127.0.0.1:65534', Origin: `chrome-extension://${ALLOWED_EXT_ID}` }
    })
    expect(wrongPortRes.statusCode).toBe(403)

    // 3. Web page Origin on WebSocket upgrade -> 403
    const webOriginWs = await dialWs({
      port,
      path: `${MV3_BRIDGE_WS_PATH}?token=${encodeURIComponent(token)}`,
      headers: { Origin: 'https://evil.example' }
    })
    expect(webOriginWs).toEqual({ ok: false, statusCode: 403 })

    // 4. Unlisted chrome-extension Origin -> 403
    const unlistedExtWs = await dialWs({
      port,
      path: `${MV3_BRIDGE_WS_PATH}?token=${encodeURIComponent(token)}`,
      headers: { Origin: `chrome-extension://${UNLISTED_EXT_ID}` }
    })
    expect(unlistedExtWs).toEqual({ ok: false, statusCode: 403 })

    // 5. Malformed short chrome-extension Origin -> 403
    const malformedExtWs = await dialWs({
      port,
      path: `${MV3_BRIDGE_WS_PATH}?token=${encodeURIComponent(token)}`,
      headers: { Origin: 'chrome-extension://abcdef' }
    })
    expect(malformedExtWs).toEqual({ ok: false, statusCode: 403 })

    // 6. Missing Origin header on WebSocket upgrade -> 403
    const missingOriginWs = await dialWs({
      port,
      path: `${MV3_BRIDGE_WS_PATH}?token=${encodeURIComponent(token)}`
    })
    expect(missingOriginWs).toEqual({ ok: false, statusCode: 403 })

    // 7. Wrong CSPRNG auth token with valid allowlisted Origin -> 401
    const badTokenWs = await dialWs({
      port,
      path: `${MV3_BRIDGE_WS_PATH}?token=wrong-token-value`,
      headers: { Origin: `chrome-extension://${ALLOWED_EXT_ID}` }
    })
    expect(badTokenWs).toEqual({ ok: false, statusCode: 401 })

    // 8. Valid Host + allowlisted chrome-extension Origin + valid token -> 200 HTTP & open WS
    const okHttp = await rawHttpGet({
      port,
      path: '/health',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: `chrome-extension://${ALLOWED_EXT_ID}`,
        Authorization: `Bearer ${token}`
      }
    })
    expect(okHttp.statusCode).toBe(200)
    expect(JSON.parse(okHttp.body)).toMatchObject({ ok: true })

    const okWs = await dialWs({
      port,
      path: `${MV3_BRIDGE_WS_PATH}?token=${encodeURIComponent(token)}`,
      headers: { Origin: `chrome-extension://${ALLOWED_EXT_ID}` }
    })
    expect(okWs.ok).toBe(true)
    if (okWs.ok) {
      sockets.push(okWs.ws)
      expect(bridge.isConnected()).toBe(true)
      expect(bridge.getStatus().extensionId).toBe(ALLOWED_EXT_ID)
    }
  })

  it('pauses on CAPTCHA, password, payment/checkout, and OTP targets before dispatching click/type', async () => {
    const bridge = new PelagoMv3BrowserBridge({ port: 0, allowedExtensionIds: [ALLOWED_EXT_ID] })
    bridges.push(bridge)
    const { port, token } = await bridge.start()

    const dialed = await dialWs({
      port,
      path: `${MV3_BRIDGE_WS_PATH}?token=${encodeURIComponent(token)}`,
      headers: { Origin: `chrome-extension://${ALLOWED_EXT_ID}` }
    })
    expect(dialed.ok).toBe(true)
    if (!dialed.ok) {
      return
    }
    sockets.push(dialed.ws)

    const dispatchedActions: string[] = []
    let nextInspection: Mv3TargetInspection = { tabId: 42, url: 'https://example.com' }

    dialed.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8')) as {
        id?: string
        method?: string
        params?: { action?: string }
      }
      if (!msg.id) {
        return
      }
      if (msg.method === 'agent.action' && msg.params?.action === 'inspectTarget') {
        dialed.ws.send(JSON.stringify({ id: msg.id, result: nextInspection }))
        return
      }
      dispatchedActions.push(`${msg.method}:${msg.params?.action ?? ''}`)
      dialed.ws.send(JSON.stringify({ id: msg.id, result: { ok: true, tabId: 42, ref: 'e1' } }))
    })

    // 1. CAPTCHA page blocks click and NEVER auto-executes even if approved_once is attempted.
    nextInspection = {
      tabId: 42,
      url: 'https://challenges.cloudflare.com/turnstile',
      title: 'Verify you are human',
      elementName: 'I am not a robot',
      iframeHints: ['https://challenges.cloudflare.com/cdn-cgi/challenge-platform']
    }
    let captchaTakeoverId = ''
    await expect(bridge.click({ ref: 'e1' })).rejects.toSatisfy((err: unknown) => {
      if (!(err instanceof Mv3BridgeError)) {
        return false
      }
      captchaTakeoverId = err.takeover?.id ?? ''
      return err.code === 'HUMAN_TAKEOVER_REQUIRED' && err.takeover?.category === 'captcha'
    })
    expect(dispatchedActions).toEqual([])
    bridge.resolveTakeover(captchaTakeoverId, 'approved_once')
    await expect(bridge.click({ ref: 'e1' })).rejects.toMatchObject({ code: 'HUMAN_TAKEOVER_REQUIRED' })
    expect(dispatchedActions).toEqual([])

    // 2. Password input blocks type
    nextInspection = {
      tabId: 42,
      url: 'https://app.example.com/login',
      tagName: 'input',
      inputType: 'password',
      autocomplete: 'current-password',
      name: 'password'
    }
    await expect(bridge.type({ ref: 'e2', text: 'example-input' })).rejects.toMatchObject({
      code: 'HUMAN_TAKEOVER_REQUIRED'
    })
    expect(dispatchedActions).toEqual([])

    // 3. OTP input blocks type
    nextInspection = {
      tabId: 42,
      url: 'https://app.example.com/mfa',
      tagName: 'input',
      inputType: 'text',
      autocomplete: 'one-time-code',
      placeholder: 'Enter 6-digit verification code'
    }
    await expect(bridge.type({ ref: 'e3', text: '123456' })).rejects.toMatchObject({
      code: 'HUMAN_TAKEOVER_REQUIRED'
    })
    expect(dispatchedActions).toEqual([])

    // 4. Payment/checkout button blocks click, then allows single execution ONLY after explicit founder approval
    nextInspection = {
      tabId: 42,
      url: 'https://checkout.stripe.com/pay/cs_test',
      tagName: 'button',
      text: 'Pay Now $49.00'
    }
    let paymentTakeoverId = ''
    await expect(bridge.click({ ref: 'e4' })).rejects.toSatisfy((err: unknown) => {
      if (!(err instanceof Mv3BridgeError)) {
        return false
      }
      paymentTakeoverId = err.takeover?.id ?? ''
      return err.code === 'HUMAN_TAKEOVER_REQUIRED' && err.takeover?.category === 'payment'
    })
    expect(dispatchedActions).toEqual([])

    bridge.resolveTakeover(paymentTakeoverId, 'approved_once')
    const approvedResult = await bridge.click({ ref: 'e4' })
    expect(approvedResult).toMatchObject({ ok: true })
    expect(dispatchedActions).toEqual(['agent.action:click'])
  })

  it('forwards Mobile Remote Browser screencast frames and remote input events', async () => {
    const bridge = new PelagoMv3BrowserBridge({ port: 0, allowedExtensionIds: [ALLOWED_EXT_ID] })
    bridges.push(bridge)
    const { port, token } = await bridge.start()

    const dialed = await dialWs({
      port,
      path: `${MV3_BRIDGE_WS_PATH}?token=${encodeURIComponent(token)}`,
      headers: { Origin: `chrome-extension://${ALLOWED_EXT_ID}` }
    })
    expect(dialed.ok).toBe(true)
    if (!dialed.ok) {
      return
    }
    sockets.push(dialed.ws)

    const receivedMethods: string[] = []
    dialed.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8')) as {
        id?: string
        method?: string
        params?: { action?: string }
      }
      if (!msg.id || !msg.method) {
        return
      }
      if (msg.method === 'agent.action' && msg.params?.action === 'inspectTarget') {
        dialed.ws.send(JSON.stringify({ id: msg.id, result: { tabId: 9, url: 'https://example.com' } }))
        return
      }
      receivedMethods.push(msg.method)
      dialed.ws.send(JSON.stringify({ id: msg.id, result: { ok: true, tabId: 9 } }))
    })

    const frames: Mv3RemoteScreencastFrame[] = []
    const unsub = bridge.onScreencastFrame((frame) => frames.push(frame))
    await bridge.startRemoteScreencast(9, { format: 'jpeg', quality: 75 })
    dialed.ws.send(
      JSON.stringify({ type: 'screencast_frame', tabId: 9, data: 'AAAA', metadata: { deviceWidth: 1280 } })
    )
    await bridge.dispatchRemoteInput(9, { kind: 'click', x: 100, y: 200 })
    await bridge.stopRemoteScreencast(9)
    unsub()

    expect(receivedMethods).toEqual([
      'remote.screencastStart',
      'remote.input',
      'remote.screencastStop'
    ])
    expect(frames).toHaveLength(1)
    expect(frames[0]).toMatchObject({ tabId: 9, data: 'AAAA' })
  })

  it('evaluates Chinese OTP and payment labels via ASCII-safe unicode regexes', () => {
    expect(
      evaluateMv3SensitiveAction('type', {
        tabId: 1,
        url: 'https://oa.example.cn/verify',
        placeholder: '\u8bf7\u8f93\u5165\u77ed\u4fe1\u9a8c\u8bc1\u7801'
      })
    ).toMatchObject({ sensitive: true, category: 'otp' })

    expect(
      evaluateMv3SensitiveAction('click', {
        tabId: 1,
        url: 'https://shop.example.cn/order',
        text: '\u7acb\u5373\u652f\u4ed8'
      })
    ).toMatchObject({ sensitive: true, category: 'payment' })
  })

  it('allows real Chromium Sec-Fetch-Site: cross-site for allowlisted chrome-extension while rejecting unlisted/missing origins', async () => {
    const bridge = new PelagoMv3BrowserBridge({ port: 0, allowedExtensionIds: [ALLOWED_EXT_ID] })
    bridges.push(bridge)
    const { port, token } = await bridge.start()

    // Real Chromium extension fetch/WS sends Sec-Fetch-Site: cross-site to 127.0.0.1 -> MUST succeed for allowlisted ID.
    const allowedCrossSiteHttp = await rawHttpGet({
      port,
      path: '/health',
      headers: {
        Host: `127.0.0.1:${port}`,
        Origin: `chrome-extension://${ALLOWED_EXT_ID}`,
        'Sec-Fetch-Site': 'cross-site',
        Authorization: `Bearer ${token}`
      }
    })
    expect(allowedCrossSiteHttp.statusCode).toBe(200)

    const allowedCrossSiteWs = await dialWs({
      port,
      path: `${MV3_BRIDGE_WS_PATH}?token=${encodeURIComponent(token)}`,
      headers: {
        Origin: `chrome-extension://${ALLOWED_EXT_ID}`,
        'Sec-Fetch-Site': 'cross-site'
      }
    })
    expect(allowedCrossSiteWs.ok).toBe(true)
    if (allowedCrossSiteWs.ok) {
      sockets.push(allowedCrossSiteWs.ws)
    }

    // Missing Origin + Sec-Fetch-Site: cross-site MUST still fail closed 403.
    const noOriginCrossSite = await rawHttpGet({
      port,
      path: '/health',
      headers: {
        Host: `127.0.0.1:${port}`,
        'Sec-Fetch-Site': 'cross-site',
        Authorization: `Bearer ${token}`
      }
    })
    expect(noOriginCrossSite.statusCode).toBe(403)

    // Unlisted extension + Sec-Fetch-Site: cross-site MUST fail closed 403.
    const unlistedCrossSite = await dialWs({
      port,
      path: `${MV3_BRIDGE_WS_PATH}?token=${encodeURIComponent(token)}`,
      headers: {
        Origin: `chrome-extension://${UNLISTED_EXT_ID}`,
        'Sec-Fetch-Site': 'cross-site'
      }
    })
    expect(unlistedCrossSite).toEqual({ ok: false, statusCode: 403 })
  })

  it('enforces Sensitive-Action Gate + strictPelagoTab on remote.screencastStart & remote.input and normalizes ref casing in approvedOnceTokens', async () => {
    const bridge = new PelagoMv3BrowserBridge({ port: 0, allowedExtensionIds: [ALLOWED_EXT_ID] })
    bridges.push(bridge)
    const { port, token } = await bridge.start()

    const dialed = await dialWs({
      port,
      path: `${MV3_BRIDGE_WS_PATH}?token=${encodeURIComponent(token)}`,
      headers: { Origin: `chrome-extension://${ALLOWED_EXT_ID}`, 'Sec-Fetch-Site': 'cross-site' }
    })
    expect(dialed.ok).toBe(true)
    if (!dialed.ok) { return }
    sockets.push(dialed.ws)

    const inspectArgsSeen: Record<string, unknown>[] = []
    const dispatchedRemote: string[] = []
    let nextInspection: Mv3TargetInspection = {
      tabId: 12,
      url: 'https://app.example.com/login',
      inputType: 'password',
      autocomplete: 'current-password'
    }

    dialed.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8')) as {
        id?: string
        method?: string
        params?: { action?: string; args?: Record<string, unknown> }
      }
      if (!msg.id || !msg.method) { return }
      if (msg.method === 'agent.action' && msg.params?.action === 'inspectTarget') {
        inspectArgsSeen.push(msg.params.args ?? {})
        dialed.ws.send(JSON.stringify({ id: msg.id, result: nextInspection }))
        return
      }
      dispatchedRemote.push(msg.method)
      dialed.ws.send(JSON.stringify({ id: msg.id, result: { ok: true, tabId: 12 } }))
    })

    // 1. remote.screencastStart blocked on password page and sends strictPelagoTab: true
    await expect(bridge.startRemoteScreencast(12)).rejects.toMatchObject({ code: 'HUMAN_TAKEOVER_REQUIRED' })
    expect(inspectArgsSeen.at(-1)?.strictPelagoTab).toBe(true)
    expect(dispatchedRemote).toEqual([])

    // 2. remote.input (text) blocked on focused password input
    await expect(bridge.dispatchRemoteInput(12, { kind: 'text', text: 'secret' })).rejects.toMatchObject({
      code: 'HUMAN_TAKEOVER_REQUIRED'
    })
    expect(inspectArgsSeen.at(-1)?.strictPelagoTab).toBe(true)
    expect(inspectArgsSeen.at(-1)?.useActiveElement).toBe(true)
    expect(dispatchedRemote).toEqual([])

    // 3. P2-3: approvedOnceTokens normalizes ref casing (approve uppercase E1 -> consumes on lowercase e1)
    nextInspection = {
      tabId: 12,
      url: 'https://checkout.stripe.com/pay/cs_case',
      tagName: 'button',
      text: 'Pay Now'
    }
    let takeoverId = ''
    await expect(bridge.click({ ref: 'E1' })).rejects.toSatisfy((err: unknown) => {
      if (!(err instanceof Mv3BridgeError)) { return false }
      takeoverId = err.takeover?.id ?? ''
      return err.code === 'HUMAN_TAKEOVER_REQUIRED'
    })
    bridge.resolveTakeover(takeoverId, 'approved_once')
    await expect(bridge.click({ ref: 'e1' })).resolves.toMatchObject({ ok: true })
  })

  it('registers browser.mv3.* outside LAZY_BROWSER_RPC_METHOD_GROUPS & browserUseEnabled gate, allows mobile resolveTakeover, streams screencast RPC, and disposes cleanly', async () => {
    // 1. Unblocked default pairing (#338 P1-1)
    setAgentBrowserUseEnabledResolver(() => false)
    try {
      expect(() => assertTeamAllowsBrowserRpc('browser.mv3.status', { kind: 'desktop' })).not.toThrow()
      expect(() => assertTeamAllowsBrowserRpc('browser.mv3.allowExtension', { kind: 'desktop' })).not.toThrow()
      expect(() => assertTeamAllowsBrowserRpc('browser.mv3.tabs', { kind: 'local-cli' })).not.toThrow()
    } finally {
      setAgentBrowserUseEnabledResolver(null)
    }

    const mv3Group = DEFAULT_LAZY_RPC_METHOD_GROUPS.find((g) => g.matches('browser.mv3.status'))
    expect(mv3Group).toBeDefined()
    expect(mv3Group).not.toBe(LAZY_BROWSER_RPC_METHOD_GROUPS[0])
    expect(mv3Group?.streamingNames).toContain('browser.mv3.remote.screencast')
    const mv3Loaded = await mv3Group!.load()
    expect(mv3Loaded.some((m) => m.name === 'browser.mv3.status')).toBe(true)
    expect(mv3Loaded.some((m) => m.name === 'browser.mv3.scroll')).toBe(true)
    expect(mv3Loaded.some((m) => m.name === 'browser.mv3.remote.screencast')).toBe(true)

    // 2. Lifecycle start & dispose (#337 P0-3)
    const singleton = await ensurePelagoMv3BrowserBridgeStarted()
    expect(getPelagoMv3BrowserBridgeIfStarted()).toBe(singleton)
    expect(singleton.getPort()).toBeGreaterThan(0)

    // 3. Mobile resolveTakeover allowed via assertHumanOwner (#337 P1-2) while agent caller is refused
    const resolveMethod = BROWSER_MV3_METHODS.find((m) => m.name === 'browser.mv3.resolveTakeover')!
    const mobileCtx = { caller: { kind: 'paired-device', deviceId: 'phone-1', agent: false }, callerScope: { kind: 'mobile', deviceId: 'phone-1' } }
    await expect(
      (resolveMethod.handler as (p: unknown, c: unknown) => Promise<unknown>)(
        { takeoverId: 'missing_id', decision: 'denied' },
        mobileCtx
      )
    ).rejects.toThrow(/Unknown takeover request/)

    const agentCtx = { caller: { kind: 'local-cli' }, callerScope: { kind: 'local-cli' } }
    await expect(
      (resolveMethod.handler as (p: unknown, c: unknown) => Promise<unknown>)(
        { takeoverId: 'missing_id', decision: 'denied' },
        agentCtx
      )
    ).rejects.toThrow(/desktop or mobile owner/i)

    // 4. Streaming screencast RPC wires bridge.onScreencastFrame() (#337 P0-1)
    singleton.allowExtensionId(ALLOWED_EXT_ID)
    const dialed = await dialWs({
      port: singleton.getPort()!,
      path: `${MV3_BRIDGE_WS_PATH}?token=${encodeURIComponent(singleton.getAuthToken())}`,
      headers: { Origin: `chrome-extension://${ALLOWED_EXT_ID}`, 'Sec-Fetch-Site': 'cross-site' }
    })
    expect(dialed.ok).toBe(true)
    if (dialed.ok) {
      sockets.push(dialed.ws)
      dialed.ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8')) as { id?: string; method?: string; params?: { action?: string } }
        if (!msg.id) { return }
        if (msg.method === 'agent.action' && msg.params?.action === 'inspectTarget') {
          dialed.ws.send(JSON.stringify({ id: msg.id, result: { tabId: 7, url: 'https://example.com' } }))
          return
        }
        dialed.ws.send(JSON.stringify({ id: msg.id, result: { ok: true, tabId: 7 } }))
        if (msg.method === 'remote.screencastStart') {
          dialed.ws.send(JSON.stringify({ type: 'screencast_frame', tabId: 7, data: 'FRAME_B64', metadata: { deviceWidth: 800 } }))
        }
      })
      const streamMethod = BROWSER_MV3_METHODS.find((m) => m.name === 'browser.mv3.remote.screencast')!
      const ac = new AbortController()
      const emitted: unknown[] = []
      const runStream = (streamMethod.handler as (p: unknown, c: unknown, emit: (v: unknown) => void) => Promise<void>)(
        { tabId: 7, format: 'jpeg', quality: 70 },
        { signal: ac.signal },
        (ev) => {
          emitted.push(ev)
          if ((ev as { type?: string }).type === 'frame') {
            ac.abort()
          }
        }
      )
      await runStream
      expect(emitted.some((e) => (e as { type?: string }).type === 'started')).toBe(true)
      expect(emitted.some((e) => (e as { type?: string; frame?: { data?: string } }).type === 'frame' && (e as { frame: { data: string } }).frame.data === 'FRAME_B64')).toBe(true)
    }

    await stopPelagoMv3BrowserBridge()
    expect(getPelagoMv3BrowserBridgeIfStarted()).toBeNull()
  })

  it('handles EADDRINUSE on the requested port gracefully without uncaught WebSocketServer error', async () => {
    const blocker = http.createServer((_req, res) => res.end('busy'))
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', () => resolve()))
    const addr = blocker.address()
    const occupiedPort = typeof addr === 'object' && addr ? addr.port : 0
    expect(occupiedPort).toBeGreaterThan(0)

    const bridge = new PelagoMv3BrowserBridge({ port: occupiedPort })
    try {
      const started = await bridge.start()
      expect(started.port).toBeGreaterThan(0)
      expect(started.port).not.toBe(occupiedPort)
      expect(bridge.getPort()).toBe(started.port)
    } finally {
      await bridge.stopServer()
      await new Promise<void>((resolve) => blocker.close(() => resolve()))
    }
  })
})
