import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type MockTab = {
  id: number
  windowId: number
  url: string
  title: string
  active: boolean
  index: number
  groupId: number
  status: string
}

type MockGroup = {
  id: number
  windowId: number
  title: string
  color: string
}

function makePngBase64(width: number, height: number): string {
  const header = Buffer.alloc(64, 0)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(header, 0)
  header.writeUInt32BE(13, 8)
  header.write('IHDR', 12, 'ascii')
  header.writeUInt32BE(width, 16)
  header.writeUInt32BE(height, 20)
  return header.toString('base64')
}

function installChromeMock() {
  let nextTabId = 100
  let nextGroupId = 10
  const tabsMap = new Map<number, MockTab>([
    [
      1,
      {
        id: 1,
        windowId: 1,
        url: 'https://user-work.example/doc',
        title: 'User Active Tab',
        active: true,
        index: 0,
        groupId: -1,
        status: 'complete'
      }
    ]
  ])
  const groupsMap = new Map<number, MockGroup>()
  const attachedSet = new Set<number>()
  const cdpCalls: { target: unknown; method: string; params: Record<string, unknown> }[] = []
  const debuggerEventListeners = new Set<
    (src: { tabId: number; sessionId?: string }, method: string, params: Record<string, unknown>) => void
  >()
  const debuggerDetachListeners = new Set<(src: { tabId: number }, reason: string) => void>()
  const tabRemovedListeners = new Set<(tabId: number) => void>()
  const tabCreatedListeners = new Set<(tab: MockTab) => void>()

  let customSendHandler:
    | ((target: { tabId: number; sessionId?: string }, method: string, params: Record<string, unknown>) => unknown)
    | null = null

  const chromeMock = {
    windows: {
      getLastFocused: vi.fn(async () => ({ id: 1, focused: true })),
      create: vi.fn(async ({ url }: { url: string }) => {
        const id = nextTabId++
        const tab: MockTab = {
          id,
          windowId: 2,
          url,
          title: 'New',
          active: false,
          index: 0,
          groupId: -1,
          status: 'complete'
        }
        tabsMap.set(id, tab)
        return { id: 2, tabs: [tab] }
      })
    },
    tabs: {
      query: vi.fn(async () => [...tabsMap.values()]),
      get: vi.fn(async (id: number) => {
        const found = tabsMap.get(id)
        if (!found) {
          throw new Error(`No tab ${id}`)
        }
        return { ...found }
      }),
      create: vi.fn(async ({ url, active, windowId }: { url: string; active: boolean; windowId: number }) => {
        const id = nextTabId++
        if (active) {
          for (const t of tabsMap.values()) {
            if (t.windowId === windowId) {
              t.active = false
            }
          }
        }
        const tab: MockTab = {
          id,
          windowId,
          url,
          title: url,
          active: Boolean(active),
          index: tabsMap.size,
          groupId: -1,
          status: 'complete'
        }
        tabsMap.set(id, tab)
        for (const fn of tabCreatedListeners) {
          fn(tab)
        }
        return { ...tab }
      }),
      update: vi.fn(async (id: number, patch: Partial<MockTab>) => {
        const found = tabsMap.get(id)
        if (!found) {
          throw new Error(`No tab ${id}`)
        }
        Object.assign(found, patch)
        return { ...found }
      }),
      remove: vi.fn(async (id: number) => {
        tabsMap.delete(id)
        for (const fn of tabRemovedListeners) {
          fn(id)
        }
      }),
      group: vi.fn(
        async ({
          tabIds,
          groupId,
          createProperties
        }: {
          tabIds: number[]
          groupId?: number
          createProperties?: { windowId: number }
        }) => {
          let gid = groupId
          if (gid === undefined) {
            gid = nextGroupId++
            groupsMap.set(gid, {
              id: gid,
              windowId: createProperties?.windowId ?? 1,
              title: '',
              color: 'grey'
            })
          }
          for (const tid of tabIds) {
            const tab = tabsMap.get(tid)
            if (tab) {
              tab.groupId = gid
            }
          }
          return gid
        }
      ),
      onRemoved: {
        addListener: (fn: (tabId: number) => void) => tabRemovedListeners.add(fn),
        removeListener: (fn: (tabId: number) => void) => tabRemovedListeners.delete(fn)
      },
      onCreated: {
        addListener: (fn: (tab: MockTab) => void) => tabCreatedListeners.add(fn),
        removeListener: (fn: (tab: MockTab) => void) => tabCreatedListeners.delete(fn)
      }
    },
    tabGroups: {
      get: vi.fn(async (id: number) => {
        const g = groupsMap.get(id)
        if (!g) {
          throw new Error(`No group ${id}`)
        }
        return { ...g }
      }),
      query: vi.fn(async ({ windowId }: { windowId?: number } = {}) =>
        [...groupsMap.values()].filter((g) => windowId === undefined || g.windowId === windowId)
      ),
      update: vi.fn(async (id: number, patch: Partial<MockGroup>) => {
        const g = groupsMap.get(id)
        if (!g) {
          throw new Error(`No group ${id}`)
        }
        Object.assign(g, patch)
        return { ...g }
      })
    },
    storage: {
      session: {
        get: vi.fn(async () => ({})),
        set: vi.fn(async () => {})
      },
      local: {
        get: vi.fn(async () => ({})),
        set: vi.fn(async () => {})
      }
    },
    debugger: {
      attach: vi.fn(async ({ tabId }: { tabId: number }) => {
        attachedSet.add(tabId)
      }),
      detach: vi.fn(async ({ tabId }: { tabId: number }) => {
        attachedSet.delete(tabId)
      }),
      sendCommand: vi.fn(
        async (
          target: { tabId: number; sessionId?: string },
          method: string,
          params: Record<string, unknown> = {}
        ) => {
          cdpCalls.push({ target, method, params })
          if (customSendHandler) {
            const custom = await customSendHandler(target, method, params)
            if (custom !== undefined) {
              return custom
            }
          }
          if (method === 'Page.getFrameTree') {
            return { frameTree: { frame: { id: 'main-frame' }, childFrames: [] } }
          }
          if (method === 'Page.createIsolatedWorld') {
            return { executionContextId: 7 }
          }
          if (method === 'Page.getLayoutMetrics') {
            return { cssVisualViewport: { clientWidth: 1280, clientHeight: 800 } }
          }
          if (method === 'Runtime.evaluate') {
            if (String(params.expression ?? '').includes('document.readyState')) {
              return { result: { value: 'complete' } }
            }
            if (String(params.expression ?? '').includes('__pelagoWatch')) {
              return { result: { value: [0, 5000] } }
            }
            if (String(params.expression ?? '').includes('location.href')) {
              return { result: { value: ['https://pelago.example/app', 'Pelago App'] } }
            }
            return { result: { value: null } }
          }
          if (method === 'Accessibility.getFullAXTree') {
            return {
              nodes: [
                { nodeId: '1', role: { value: 'RootWebArea' }, childIds: ['2'] },
                {
                  nodeId: '2',
                  parentId: '1',
                  role: { value: 'button' },
                  name: { value: 'Submit' },
                  backendDOMNodeId: 501
                }
              ]
            }
          }
          if (method === 'DOM.resolveNode') {
            return { object: { objectId: 'obj-501' } }
          }
          if (method === 'DOM.getContentQuads') {
            return { quads: [[10, 10, 110, 10, 110, 50, 10, 50]] }
          }
          if (method === 'Runtime.callFunctionOn') {
            if (String(params.functionDeclaration ?? '').includes('isConnected')) {
              return { result: { value: true } }
            }
            return { result: { value: '' } }
          }
          return {}
        }
      ),
      onEvent: {
        addListener: (
          fn: (
            src: { tabId: number; sessionId?: string },
            method: string,
            params: Record<string, unknown>
          ) => void
        ) => debuggerEventListeners.add(fn),
        removeListener: (
          fn: (
            src: { tabId: number; sessionId?: string },
            method: string,
            params: Record<string, unknown>
          ) => void
        ) => debuggerEventListeners.delete(fn)
      },
      onDetach: {
        addListener: (fn: (src: { tabId: number }, reason: string) => void) =>
          debuggerDetachListeners.add(fn),
        removeListener: (fn: (src: { tabId: number }, reason: string) => void) =>
          debuggerDetachListeners.delete(fn)
      }
    }
  }

  vi.stubGlobal('chrome', chromeMock)
  return {
    chromeMock,
    tabsMap,
    groupsMap,
    attachedSet,
    cdpCalls,
    setSendHandler(
      fn:
        | ((
            target: { tabId: number; sessionId?: string },
            method: string,
            params: Record<string, unknown>
          ) => unknown)
        | null
    ) {
      customSendHandler = fn
    },
    emitDebuggerEvent(
      src: { tabId: number; sessionId?: string },
      method: string,
      params: Record<string, unknown>
    ) {
      for (const fn of debuggerEventListeners) {
        fn(src, method, params)
      }
    },
    emitDebuggerDetach(tabId: number, reason: string) {
      attachedSet.delete(tabId)
      for (const fn of debuggerDetachListeners) {
        fn({ tabId }, reason)
      }
    }
  }
}

const EXT_DIR = path.resolve(process.cwd(), 'extensions/pelago-browser-mv3')

describe('Pelago MV3 Extension runtime guarantees (isolation, 20s auto-detach, USER_STOPPED, 32x32 fix, OOPIF/Shadow, OUTCOME_UNKNOWN, CJK IME)', () => {
  beforeEach(() => {
    vi.useRealTimers()
  })

  afterEach(async () => {
    const cdp = await import('../../../../extensions/pelago-browser-mv3/cdp.js')
    const iso = await import('../../../../extensions/pelago-browser-mv3/tabs-isolation.js')
    cdp.resetAllCdpState()
    iso.resetIsolationState()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('strictly excludes human.js and anti-bot evasion from extensions/pelago-browser-mv3/', () => {
    const files = readdirSync(EXT_DIR)
    expect(existsSync(path.join(EXT_DIR, 'human.js'))).toBe(false)
    expect(files).toContain('manifest.json')
    expect(files).toContain('input.js')
    for (const file of files.filter((f) => f.endsWith('.js'))) {
      const content = readFileSync(path.join(EXT_DIR, file), 'utf8')
      expect(content).not.toMatch(/human\.js|bezier|stealth|anti-?bot/i)
    }
  })

  it('isolates agent tabs in a purple Pelago Tab Group without switching the user active tab', async () => {
    const env = installChromeMock()
    const iso = await import('../../../../extensions/pelago-browser-mv3/tabs-isolation.js')

    const created = await iso.openAgentTab('sess-1', 'https://docs.example.com')
    expect(created.active).toBe(false)
    expect(env.tabsMap.get(1)?.active).toBe(true)

    const group = env.groupsMap.get(env.tabsMap.get(created.id)!.groupId)
    expect(group?.title).toBe('Pelago')
    expect(group?.color).toBe('purple')

    // Requesting the user's active tab t1 opens a background copy instead of touching t1.
    const resolvedId = await iso.resolveAgentTab('sess-1', 1)
    expect(resolvedId).not.toBe(1)
    expect(env.tabsMap.get(1)?.active).toBe(true)
    expect(iso.sessionNotes.get('sess-1')).toContain('belongs to the user')

    // Closing a user tab is strictly refused.
    await expect(iso.closeAgentTab(1)).rejects.toMatchObject({ code: 'UNACTIONABLE' })
  })

  it('auto-detaches debugger after 20s idle and immediately halts on USER_STOPPED without re-attaching', async () => {
    vi.useFakeTimers()
    const env = installChromeMock()
    const cdp = await import('../../../../extensions/pelago-browser-mv3/cdp.js')

    await cdp.attach(100)
    expect(env.attachedSet.has(100)).toBe(true)

    cdp.release(100)
    await vi.advanceTimersByTimeAsync(19_500)
    expect(env.attachedSet.has(100)).toBe(true)

    await vi.advanceTimersByTimeAsync(600)
    expect(env.attachedSet.has(100)).toBe(false)

    // Re-attach and simulate user clicking Cancel on Chrome's debugger banner -> USER_STOPPED hard stop.
    await cdp.attach(100)
    env.emitDebuggerDetach(100, 'canceled_by_user')
    expect(cdp.state(100).stoppedByUser).toBe(true)

    await expect(cdp.attach(100)).rejects.toMatchObject({ code: 'USER_STOPPED' })
    expect(env.attachedSet.has(100)).toBe(false)
  })

  it('recovers from Windows 32x32 occluded background screenshot via Page.startScreencast fallback without focusing the tab', async () => {
    const env = installChromeMock()
    const cdp = await import('../../../../extensions/pelago-browser-mv3/cdp.js')
    const shotMod = await import('../../../../extensions/pelago-browser-mv3/screenshot-capture.js')

    const tiny32x32 = makePngBase64(32, 32)
    const full1280x800 = makePngBase64(1280, 800)

    env.setSendHandler((target, method, params) => {
      if (method === 'Page.captureScreenshot') {
        return { data: tiny32x32 }
      }
      if (method === 'Page.startScreencast' && Number(params.maxWidth) > 32) {
        queueMicrotask(() => {
          env.emitDebuggerEvent(
            { tabId: target.tabId },
            'Page.screencastFrame',
            { sessionId: 77, data: full1280x800, metadata: { deviceWidth: 1280, deviceHeight: 800 } }
          )
        })
        return {}
      }
      return undefined
    })

    const t = await cdp.attach(100)
    const result = await shotMod.captureBackgroundSafe(t, { format: 'png' }, 3000)
    expect(result).toMatchObject({
      data: full1280x800,
      recoveredViaScreencast: true,
      width: 1280,
      height: 800
    })
    // User's active tab t1 remained active the entire time.
    expect(env.tabsMap.get(1)?.active).toBe(true)
  })

  it('computes OOPIF iframe offsets, detects Shadow DOM occlusion, and blocks duplicate clicks after OUTCOME_UNKNOWN', async () => {
    const env = installChromeMock()
    const cdp = await import('../../../../extensions/pelago-browser-mv3/cdp.js')
    const agent = await import('../../../../extensions/pelago-browser-mv3/agent.js')

    // 1. OOPIF offset + Shadow DOM occlusion rejection
    const t = await cdp.attach(100)
    t.frameOf.set('oopif-session-1', { frame: 'child-frame-1', parent: undefined })
    env.setSendHandler((_target, method, params) => {
      if (method === 'DOM.getFrameOwner') {
        return { backendNodeId: 900 }
      }
      if (method === 'DOM.getBoxModel') {
        return { model: { content: [200, 150, 500, 150, 500, 400, 200, 400] } }
      }
      if (method === 'Runtime.callFunctionOn' && String(params.functionDeclaration ?? '').includes('deepPoint')) {
        return { result: { value: '<div#cookie-banner> "Accept cookies"' } }
      }
      return undefined
    })

    await expect(
      agent.resolveActionPoint(t, {
        ref: 'e1',
        role: 'button',
        name: 'Pay',
        backend: 501,
        objectId: 'obj-501',
        sid: 'oopif-session-1'
      })
    ).rejects.toSatisfy((err: { code?: string; message?: string }) => {
      return err.code === 'UNACTIONABLE' && String(err.message).includes('<div#cookie-banner>')
    })

    // When unoccluded, OOPIF offset (200, 150) is added to local quad center (60, 30) -> (260, 180).
    env.setSendHandler((_target, method, params) => {
      if (method === 'DOM.getFrameOwner') {
        return { backendNodeId: 900 }
      }
      if (method === 'DOM.getBoxModel') {
        return { model: { content: [200, 150, 500, 150, 500, 400, 200, 400] } }
      }
      if (method === 'Runtime.callFunctionOn' && String(params.functionDeclaration ?? '').includes('deepPoint')) {
        return { result: { value: '' } }
      }
      return undefined
    })
    const pt = await agent.resolveActionPoint(t, {
      ref: 'e1',
      role: 'button',
      name: 'Continue',
      backend: 501,
      objectId: 'obj-501',
      sid: 'oopif-session-1'
    })
    expect(pt).toEqual({ x: 260, y: 180 })

    // 2. OUTCOME_UNKNOWN anti-double-click guard: disconnect mid-click after mousePressed was sent.
    env.setSendHandler(null)
    const snap = await agent.runAgentAction('snapshot', 'sess-click', {})
    expect(snap.count).toBeGreaterThan(0)

    env.setSendHandler((_target, method, params) => {
      if (method === 'Input.dispatchMouseEvent' && params.type === 'mouseReleased') {
        throw new Error('Execution context was destroyed during navigation')
      }
      return undefined
    })
    await expect(
      agent.runAgentAction('click', 'sess-click', { ref: 'e1', tab: snap.tabId })
    ).rejects.toMatchObject({ code: 'OUTCOME_UNKNOWN' })

    // Immediate retry of same ref WITHOUT fresh snapshot is refused with OUTCOME_UNKNOWN!
    env.setSendHandler(null)
    await expect(
      agent.runAgentAction('click', 'sess-click', { ref: 'e1', tab: snap.tabId })
    ).rejects.toSatisfy((err: { code?: string; message?: string }) => {
      return err.code === 'OUTCOME_UNKNOWN' && String(err.message).includes('Refusing automatic retry')
    })
  })

  it('dispatches clean CJK IME composition events via input.js without anti-bot jitter', async () => {
    const env = installChromeMock()
    const cdp = await import('../../../../extensions/pelago-browser-mv3/cdp.js')
    const input = await import('../../../../extensions/pelago-browser-mv3/input.js')

    const t = await cdp.attach(100)
    env.cdpCalls.length = 0
    await input.typeText(t, 'Hello \u4f60\u597d\u4e16\u754c!')

    const methods = env.cdpCalls.map((call) => `${call.method}:${JSON.stringify(call.params.text ?? '')}`)
    expect(methods).toEqual([
      'Input.insertText:"Hello "',
      'Input.imeSetComposition:"\u4f60\u597d\u4e16\u754c"',
      'Input.insertText:"\u4f60\u597d\u4e16\u754c"',
      'Input.imeSetComposition:""',
      'Input.insertText:"!"'
    ])
  })

  it('refuses remote.screencastStart, remote.input, and strictPelagoTab inspectTarget on user tabs outside Pelago Tab Group', async () => {
    const env = installChromeMock()
    const remote = await import('../../../../extensions/pelago-browser-mv3/remote-control.js')
    const agent = await import('../../../../extensions/pelago-browser-mv3/agent.js')
    const iso = await import('../../../../extensions/pelago-browser-mv3/tabs-isolation.js')

    // User tab 1 is NOT in a Pelago Tab Group -> MUST fail closed without attaching debugger!
    await expect(remote.startRemoteScreencastForPelagoTab({ tabId: 1 })).rejects.toMatchObject({
      code: 'USER_TAB_FORBIDDEN'
    })
    await expect(
      remote.dispatchRemoteInputForPelagoTab({ tabId: 1, kind: 'click', x: 50, y: 50 })
    ).rejects.toMatchObject({ code: 'USER_TAB_FORBIDDEN' })
    await expect(
      agent.runAgentAction('inspectTarget', 'remote', { tab: 1, strictPelagoTab: true })
    ).rejects.toMatchObject({ code: 'USER_TAB_FORBIDDEN' })
    expect(env.attachedSet.has(1)).toBe(false)

    // Pelago-owned tab succeeds cleanly.
    const pelagoTab = await iso.openAgentTab('sess-remote', 'https://example.com')
    await expect(remote.startRemoteScreencastForPelagoTab({ tabId: pelagoTab.id })).resolves.toMatchObject({
      ok: true,
      tabId: pelagoTab.id
    })
    await expect(
      remote.dispatchRemoteInputForPelagoTab({ tabId: pelagoTab.id, kind: 'click', x: 20, y: 30 })
    ).resolves.toMatchObject({ ok: true, tabId: pelagoTab.id })
  })

  it('inspects wrapper-child password inputs and Shadow DOM Turnstile iframes inside INSPECT_TARGET_FN', async () => {
    const agent = await import('../../../../extensions/pelago-browser-mv3/agent.js')
    const { evaluateMv3SensitiveAction } = await import('./mv3-sensitive-action-gate')

    // Build a lightweight synthetic DOM tree with a wrapper <div> containing <input type="password">
    // AND a Shadow DOM host containing a Cloudflare Turnstile <iframe>.
    const pwInput = {
      nodeType: 1,
      tagName: 'INPUT',
      id: 'user-pw',
      children: [],
      getAttribute: (k: string) => ({ type: 'password', autocomplete: 'current-password', name: 'pwd' }[k] ?? null)
    }
    const wrapperDiv = {
      nodeType: 1,
      tagName: 'DIV',
      id: 'pw-wrapper',
      children: [pwInput],
      innerText: '',
      getAttribute: () => null,
      closest: () => null
    }
    const turnstileIframe = {
      nodeType: 1,
      tagName: 'IFRAME',
      id: 'cf-turnstile',
      src: 'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile',
      children: [],
      getAttribute: (k: string) => (k === 'src' ? 'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile' : null)
    }
    const shadowHost = {
      nodeType: 1,
      tagName: 'DIV',
      id: 'captcha-host',
      children: [],
      shadowRoot: { nodeType: 11, children: [turnstileIframe] },
      getAttribute: () => null
    }
    const fakeDocument = {
      title: 'Sign in',
      body: { innerText: 'Sign in to workspace' },
      documentElement: { nodeType: 1, tagName: 'HTML', children: [wrapperDiv, shadowHost] }
    }
    const fn = new Function('document', 'location', `return (${agent.INSPECT_TARGET_FN});`)(
      fakeDocument,
      { href: 'https://app.example.com/signin' }
    )
    const inspected = fn.call(wrapperDiv)
    expect(inspected.inputType).toBe('password')
    expect(inspected.autocomplete).toBe('current-password')
    expect(inspected.iframeHints).toContain(
      'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile'
    )
    expect(evaluateMv3SensitiveAction('type', { tabId: 1, ...inspected })).toMatchObject({
      sensitive: true,
      category: 'captcha'
    })
    expect(
      evaluateMv3SensitiveAction('type', { tabId: 1, ...inspected, iframeHints: [] })
    ).toMatchObject({ sensitive: true, category: 'password' })
  })

  it('clips screenshot to element bounding box when --ref is provided and parses JPEG SOF past >4KB EXIF/ICC', async () => {
    const env = installChromeMock()
    const agent = await import('../../../../extensions/pelago-browser-mv3/agent.js')
    const shotMod = await import('../../../../extensions/pelago-browser-mv3/screenshot-capture.js')

    // 1. JPEG with 10KB APP1 EXIF segment before SOF0 (width=640, height=480) and occluded (32x32)
    const buildJpegWithLargeExif = (w: number, h: number, exifPayloadLen: number): string => {
      const app1Len = exifPayloadLen + 2
      const buf = Buffer.alloc(2 + 2 + app1Len + 11 + 2, 0)
      let off = 0
      buf[off++] = 0xff; buf[off++] = 0xd8 // SOI
      buf[off++] = 0xff; buf[off++] = 0xe1 // APP1
      buf.writeUInt16BE(app1Len, off); off += 2
      off += exifPayloadLen
      buf[off++] = 0xff; buf[off++] = 0xc0 // SOF0
      buf.writeUInt16BE(9, off); off += 2
      buf[off++] = 8 // precision
      buf.writeUInt16BE(h, off); off += 2
      buf.writeUInt16BE(w, off); off += 2
      buf[off++] = 3 // components
      buf[off++] = 0xff; buf[off++] = 0xd9 // EOI
      return buf.toString('base64')
    }
    const largeExif640 = buildJpegWithLargeExif(640, 480, 10_000)
    expect(shotMod.parseImageDimensionsFromBase64(largeExif640)).toEqual({
      width: 640,
      height: 480,
      format: 'jpeg'
    })
    const largeExifOccluded = buildJpegWithLargeExif(32, 32, 10_000)
    expect(shotMod.isOccludedOrTinyCapture({ data: largeExifOccluded })).toBe(true)

    // 2. screenshot --ref passes clip bounding box + scroll offset to Page.captureScreenshot
    const snap = await agent.runAgentAction('snapshot', 'sess-clip', {})
    const captured: Record<string, unknown>[] = []
    env.setSendHandler((_target, method, params) => {
      if (method === 'Page.getLayoutMetrics') {
        return { cssVisualViewport: { clientWidth: 1280, clientHeight: 800, pageX: 5, pageY: 20 } }
      }
      if (method === 'Page.captureScreenshot') {
        captured.push(params)
        return { data: makePngBase64(100, 40) }
      }
      return undefined
    })
    const shot = await agent.runAgentAction('screenshot', 'sess-clip', {
      tab: snap.tabId,
      ref: 'e1',
      format: 'png'
    })
    expect(shot.ok).toBe(true)
    expect(captured[0]?.clip).toEqual({ x: 15, y: 30, width: 100, height: 40, scale: 1 })
    expect(captured[0]?.captureBeyondViewport).toBe(true)
  })
})
