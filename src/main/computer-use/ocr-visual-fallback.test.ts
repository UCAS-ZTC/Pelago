import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Click, ComputerObserveTarget } from '../../shared/rpc-contract/computer/computer-schemas-params'
import { DesktopScriptIsolatedHostPool } from '../computer/desktop-script/desktop-script-isolated-host-pool'
import { DesktopScriptProviderClient } from '../computer/desktop-script/desktop-script-provider-client'
import { MacOSNativeProviderClient } from '../computer/macos-native/macos-native-provider-client'
import type { BridgeRequest, BridgeResponse } from '../computer/desktop-script/desktop-script-provider-types'
import {
  appendVisualRefsToTreeText,
  isVisualRef,
  normalizeVisualRefs,
  resolveVisualRefClickPoint,
  runWindowsWinRtOcrFromPngBuffer,
  shouldTriggerOcrFallback
} from './ocr-visual-fallback'
import {
  buildIsolatedEndpointPath,
  buildUnixIsolatedSocketPath,
  buildWindowsIsolatedPipeName,
  computeChannelIsolationHash,
  IsolatedChannelPool,
  MAX_UNIX_SOCKET_PATH_BYTES
} from './session-pipe-isolation'

describe('OCR visual fallback (v1..vN) schema normalization & targeting', () => {
  it('normalizes WinRT and Apple Vision regions into deterministic reading-order v1..vN refs', () => {
    const normalized = normalizeVisualRefs(
      [
        { text: '  Send  ', bounds: { x: 420, y: 205, width: 64, height: 28 }, confidence: 0.94, source: 'winrt-ocr' },
        { text: 'Cancel', bounds: { x: 300, y: 200, width: 70, height: 28 }, confidence: 1.5, source: 'apple-vision' },
        { text: 'WeChat', bounds: { x: 24, y: 12, width: 110, height: 24 }, confidence: -0.2 },
        { text: '   ', bounds: { x: 10, y: 10, width: 20, height: 20 }, confidence: 0.9 },
        { text: 'ZeroWidth', bounds: { x: 10, y: 10, width: 0, height: 20 }, confidence: 0.9 }
      ],
      { defaultSource: 'winrt-ocr' }
    )

    expect(normalized).toEqual([
      {
        ref: 'v1',
        text: 'WeChat',
        bounds: { x: 24, y: 12, width: 110, height: 24 },
        confidence: 0,
        source: 'winrt-ocr'
      },
      {
        ref: 'v2',
        text: 'Cancel',
        bounds: { x: 300, y: 200, width: 70, height: 28 },
        confidence: 1,
        source: 'apple-vision'
      },
      {
        ref: 'v3',
        text: 'Send',
        bounds: { x: 420, y: 205, width: 64, height: 28 },
        confidence: 0.94,
        source: 'winrt-ocr'
      }
    ])
  })

  it('scales OCR coordinates and respects maxResults cap', () => {
    const refs = normalizeVisualRefs(
      [
        { text: 'First', bounds: { x: 10, y: 10, width: 50, height: 20 } },
        { text: 'Second', bounds: { x: 10, y: 50, width: 50, height: 20 } },
        { text: 'Third', bounds: { x: 10, y: 90, width: 50, height: 20 } }
      ],
      { maxResults: 2, coordinateScale: 2 }
    )
    expect(refs).toHaveLength(2)
    expect(refs[0].bounds).toEqual({ x: 20, y: 20, width: 100, height: 40 })
    expect(refs[1].ref).toBe('v2')
  })

  it('triggers OCR fallback explicitly or on sparse AX trees (WeChat/WPS/legacy ERP)', () => {
    expect(shouldTriggerOcrFallback({ ocr: true, elementCount: 150 })).toBe(true)
    expect(shouldTriggerOcrFallback({ ocr: false, elementCount: 0 })).toBe(false)
    expect(shouldTriggerOcrFallback({ elementCount: 0 })).toBe(true)
    expect(shouldTriggerOcrFallback({ elementCount: 3 })).toBe(true)
    expect(shouldTriggerOcrFallback({ elementCount: 25, hasActionableElements: true })).toBe(false)
    expect(shouldTriggerOcrFallback({ elementCount: 5, hasActionableElements: false })).toBe(true)
  })

  it('resolves vK visual refs to window center coordinates and rejects invalid or stale refs', () => {
    const refs = normalizeVisualRefs([
      { text: 'Approve', bounds: { x: 100, y: 200, width: 80, height: 40 }, confidence: 0.99 }
    ])
    expect(isVisualRef('v1')).toBe(true)
    expect(isVisualRef('v0')).toBe(false)
    expect(isVisualRef('e1')).toBe(false)

    const point = resolveVisualRefClickPoint(refs, 'v1')
    expect(point.x).toBe(140)
    expect(point.y).toBe(220)
    expect(point.target.text).toBe('Approve')

    const scaled = resolveVisualRefClickPoint(refs, 'v1', 0.5)
    expect(scaled.x).toBe(280)
    expect(scaled.y).toBe(440)

    expect(() => resolveVisualRefClickPoint(refs, 'v9')).toThrow(/not in the current cached snapshot/i)
    expect(() => resolveVisualRefClickPoint(refs, 'e1')).toThrow(/must match v1\.\.vN/i)
  })

  it('appends formatted [Visual OCR Targets] lines to snapshot treeText', () => {
    const refs = normalizeVisualRefs([
      { text: 'Submit Order', bounds: { x: 12, y: 34, width: 96, height: 26 } }
    ])
    const rendered = appendVisualRefsToTreeText('App=LegacyERP', refs)
    expect(rendered).toContain('[Visual OCR Targets]')
    expect(rendered).toContain('[v1] "Submit Order" (x=12, y=34, 96x26)')
  })

  it('degrades gracefully when WinRT OCR is unavailable or fails', async () => {
    const nonWin = await runWindowsWinRtOcrFromPngBuffer(Buffer.from([1, 2, 3]), {
      platform: 'linux'
    })
    expect(nonWin).toEqual([])

    const failed = await runWindowsWinRtOcrFromPngBuffer(Buffer.from([1, 2, 3]), {
      platform: 'win32',
      runner: async () => {
        throw new Error('WinRT language pack missing')
      }
    })
    expect(failed).toEqual([])

    const ok = await runWindowsWinRtOcrFromPngBuffer(Buffer.from([1, 2, 3]), {
      platform: 'win32',
      runner: async () => [
        { text: 'Confirm', bounds: { x: 50, y: 80, width: 60, height: 24 }, confidence: 0.97 }
      ]
    })
    expect(ok).toEqual([
      {
        ref: 'v1',
        text: 'Confirm',
        bounds: { x: 50, y: 80, width: 60, height: 24 },
        confidence: 0.97,
        source: 'winrt-ocr'
      }
    ])
  })
})

describe('DesktopScriptProviderClient OCR snapshot & visualRef click integration', () => {
  it('forwards ocr + channelKey, renders v1..vN visualRefs, and clicks by visualRef', async () => {
    const requests: BridgeRequest[] = []
    const fakeHost = {
      request: vi.fn(async (req: BridgeRequest): Promise<BridgeResponse> => {
        requests.push(req)
        if (req.tool === 'handshake') {
          return {
            ok: true,
            capabilities: {
              platform: 'win32',
              provider: 'orca-computer-use-windows',
              providerVersion: '1.0.0',
              protocolVersion: 1,
              supports: {
                apps: { list: true, bundleIds: false, pids: true, launch: true },
                windows: { list: true, targetById: true, targetByIndex: true, focus: false, moveResize: false },
                observation: { screenshot: true, annotatedScreenshot: false, elementFrames: true, ocr: true, disabledState: true },
                actions: {
                  click: true,
                  typeText: true,
                  pressKey: true,
                  hotkey: true,
                  pasteText: true,
                  scroll: true,
                  drag: true,
                  setValue: true,
                  performAction: true
                },
                surfaces: { menus: false, dialogs: false, dock: false, menubar: false }
              }
            }
          }
        }
        return {
          ok: true,
          snapshot: {
            snapshotId: 'snap-1',
            app: { name: 'WeChat', pid: 4242 },
            windowTitle: 'WeChat',
            windowId: 101,
            windowBounds: { x: 0, y: 0, width: 800, height: 600 },
            treeLines: [],
            elements: [],
            ocrUsed: true,
            visualRefs: [
              { ref: 'v1', text: 'Search', bounds: { x: 20, y: 10, width: 120, height: 30 }, confidence: 0.98, source: 'winrt-ocr' },
              { ref: 'v2', text: 'Send', bounds: { x: 640, y: 520, width: 80, height: 32 }, confidence: 0.95, source: 'winrt-ocr' }
            ]
          },
          action: req.tool === 'click' ? { path: 'synthetic', delivery: 'foreground' } : undefined
        }
      }),
      dispose: vi.fn()
    }

    const client = new DesktopScriptProviderClient('windows', 'runtime.ps1', fakeHost as never)
    const state = await client.snapshot({
      app: 'WeChat',
      ocr: true,
      ocrLanguages: ['zh-Hans', 'en-US'],
      session: 'sess-alpha',
      noScreenshot: true
    })

    expect(requests[0]).toMatchObject({
      tool: 'get_app_state',
      app: 'WeChat',
      ocr: true,
      ocrLanguages: ['zh-Hans', 'en-US']
    })
    expect(requests[0].channelKey).toMatch(/^[0-9a-f]{16}$/)
    expect(state.snapshot.ocrUsed).toBe(true)
    expect(state.snapshot.visualRefs).toHaveLength(2)
    expect(state.snapshot.treeText).toContain('[v2] "Send"')

    await client.action('click', {
      app: 'WeChat',
      visualRef: 'v2',
      session: 'sess-alpha',
      restoreWindow: true,
      noScreenshot: true
    })

    const clickReq = requests.find((r) => r.tool === 'click')
    expect(clickReq).toMatchObject({
      tool: 'click',
      visualRef: 'v2',
      x: 680,
      y: 536
    })
  })
})

describe('RPC schemas for ocr and visualRef', () => {
  it('accepts ocr flags and visualRef clicks while rejecting invalid/conflicting targets', () => {
    expect(
      ComputerObserveTarget.safeParse({
        app: 'WPS',
        ocr: true,
        ocrLanguages: ['zh-Hans', 'en-US']
      }).success
    ).toBe(true)

    expect(Click.safeParse({ app: 'WPS', visualRef: 'v3' }).success).toBe(true)
    expect(Click.safeParse({ app: 'WPS', visualRef: 'v0' }).success).toBe(false)
    expect(Click.safeParse({ app: 'WPS', visualRef: 'e3' }).success).toBe(false)
    expect(Click.safeParse({ app: 'WPS', visualRef: 'v3', elementIndex: 1 }).success).toBe(false)
    expect(Click.safeParse({ app: 'WPS', visualRef: 'v3', x: 10, y: 20 }).success).toBe(false)
  })
})

describe('SHA-1 pipe/socket isolation & multi-channel session pool', () => {
  it('produces deterministic SHA-1 pipe and unix socket names isolated per user/session/channel', () => {
    const idA1 = { userId: 'uid:1000', sessionId: 'sess-1', channelId: 'ch-a', workspaceId: 'ws-1' }
    const idA2 = { userId: 'uid:1000', sessionId: 'sess-1', channelId: 'ch-a', workspaceId: 'ws-1' }
    const idB = { userId: 'uid:1001', sessionId: 'sess-1', channelId: 'ch-a', workspaceId: 'ws-1' }
    const idC = { userId: 'uid:1000', sessionId: 'sess-2', channelId: 'ch-a', workspaceId: 'ws-1' }

    expect(computeChannelIsolationHash(idA1).sha1).toBe(computeChannelIsolationHash(idA2).sha1)
    expect(computeChannelIsolationHash(idA1).sha1).toMatch(/^[0-9a-f]{40}$/)
    expect(computeChannelIsolationHash(idA1).sha1).not.toBe(computeChannelIsolationHash(idB).sha1)
    expect(computeChannelIsolationHash(idA1).sha1).not.toBe(computeChannelIsolationHash(idC).sha1)

    const winPipe = buildWindowsIsolatedPipeName(idA1)
    expect(winPipe).toMatch(/^\\\\\.\\pipe\\pelago-cu-[0-9a-f]{16}$/)
    expect(winPipe).not.toBe(buildWindowsIsolatedPipeName(idB))

    const longBase = `/var/folders/${'a'.repeat(120)}`
    const unixSock = buildUnixIsolatedSocketPath(idA1, longBase)
    expect(Buffer.byteLength(unixSock, 'utf8')).toBeLessThanOrEqual(MAX_UNIX_SOCKET_PATH_BYTES)
    expect(unixSock).toMatch(/pelago-cu-[0-9a-f]{16}\.sock$/)

    expect(buildIsolatedEndpointPath(idA1, { platform: 'win32' })).toBe(winPipe)
    expect(buildIsolatedEndpointPath(idA1, { platform: 'darwin', baseDir: '/tmp' })).toContain(
      'pelago-cu-'
    )
  })

  it('isolates parallel channels and supports targeted disposal and idle eviction', () => {
    let now = 1_000
    const disposed: string[] = []
    const pool = new IsolatedChannelPool<{ id: string }>({
      platform: 'win32',
      now: () => now,
      onDispose: (entry) => disposed.push(entry.connection.id)
    })

    const ch1 = pool.acquire({ userId: 'u1', sessionId: 's1' }, (ep) => ({ id: `conn:${ep}` }))
    const ch2 = pool.acquire({ userId: 'u1', sessionId: 's2' }, (ep) => ({ id: `conn:${ep}` }))
    expect(ch1.endpoint).not.toBe(ch2.endpoint)
    expect(pool.size()).toBe(2)

    // Re-acquiring s1 reuses its existing connection and refreshes lastUsedAt.
    now = 5_000
    const ch1Again = pool.acquire({ userId: 'u1', sessionId: 's1' }, () => ({ id: 'should-not-run' }))
    expect(ch1Again.connection).toBe(ch1.connection)

    // Evicting channels idle >= 3000ms evicts s2 (last used at 1000) while keeping s1 (5000).
    expect(pool.evictIdle(3_000)).toBe(1)
    expect(pool.has({ userId: 'u1', sessionId: 's1' })).toBe(true)
    expect(pool.has({ userId: 'u1', sessionId: 's2' })).toBe(false)
    expect(disposed).toEqual([ch2.connection.id])

    expect(pool.disposeChannel({ userId: 'u1', sessionId: 's1' })).toBe(true)
    expect(pool.size()).toBe(0)
  })

  it('uses transitive Math.floor(y / 10) OCR reading-order sort matching runtime.ps1 and wires isolated host pools + macOS identity', async () => {
    // Non-transitive Math.abs(dy) > 10 broke ordering across y=9, y=15, y=21; bucketed floor(y/10) is transitive & stable across permutations.
    const a = { text: 'TopRight', bounds: { x: 200, y: 9, width: 40, height: 10 } }
    const b = { text: 'MidLeft', bounds: { x: 10, y: 15, width: 40, height: 10 } }
    const c = { text: 'LowLeft', bounds: { x: 20, y: 21, width: 40, height: 10 } }
    const order1 = normalizeVisualRefs([a, b, c]).map((r) => `${r.ref}:${r.text}`)
    const order2 = normalizeVisualRefs([c, a, b]).map((r) => `${r.ref}:${r.text}`)
    const order3 = normalizeVisualRefs([b, c, a]).map((r) => `${r.ref}:${r.text}`)
    expect(order1).toEqual(['v1:TopRight', 'v2:MidLeft', 'v3:LowLeft'])
    expect(order2).toEqual(order1)
    expect(order3).toEqual(order1)

    // DesktopScriptIsolatedHostPool creates separate SHA-1 isolated hosts per channelKey.
    const hostPool = new DesktopScriptIsolatedHostPool('runtime.ps1')
    const hA = hostPool.resolveHost('aaaa1111bbbb2222')
    const hB = hostPool.resolveHost('cccc3333dddd4444')
    expect(hA).not.toBe(hB)
    expect(hostPool.resolveHost('aaaa1111bbbb2222')).toBe(hA)
    expect(hostPool.size()).toBe(2)
    hostPool.disposeAll()

    // runtime.ps1 accepts -ChannelKey and reads operation.channelKey for pipe isolation.
    const ps1 = await readFile(resolve(process.cwd(), 'native/computer-use-windows/runtime.ps1'), 'utf8')
    expect(ps1).toContain('[string]$ChannelKey')
    expect(ps1).toContain('$operation.channelKey')
    expect(ps1).toContain('pelago-cu-')

    // MacOSNativeProviderClient always carries a default or explicit ChannelIsolationIdentity.
    const macClient = new MacOSNativeProviderClient({ userId: 'u-test', sessionId: 's-test' })
    expect(macClient).toBeInstanceOf(MacOSNativeProviderClient)
  })
})
