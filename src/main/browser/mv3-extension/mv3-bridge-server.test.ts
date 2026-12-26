import http from 'node:http'
import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { MV3_BRIDGE_WS_PATH, Mv3BridgeError, PelagoMv3BrowserBridge } from './mv3-bridge-server'
import { evaluateMv3SensitiveAction } from './mv3-sensitive-action-gate'
import type { Mv3RemoteScreencastFrame, Mv3TargetInspection } from './mv3-bridge-types'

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
      const msg = JSON.parse(raw.toString('utf8')) as { id?: string; method?: string }
      if (!msg.id || !msg.method) {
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
})
