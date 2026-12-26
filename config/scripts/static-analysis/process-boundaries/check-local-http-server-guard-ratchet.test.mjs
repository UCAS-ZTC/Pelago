import { describe, expect, it } from 'vitest'
import {
  AUDITED_LOCAL_HTTP_SERVER_ALLOWLIST,
  collectMainSources,
  evaluateLocalHttpServerSources,
  inspectLocalHttpServerSource
} from './check-local-http-server-guard-ratchet.mjs'

describe('check-local-http-server-guard-ratchet', () => {
  it('passes against the real src/main/ tree with 0 unguarded listeners and 0 stale allowlist entries', () => {
    const report = evaluateLocalHttpServerSources(collectMainSources())
    expect(report.unguarded).toEqual([])
    expect(report.staleAllowlist).toEqual([])
    expect(report.guarded.map((entry) => entry.file)).toEqual([
      'src/main/agent-hooks/server/server-lifecycle.ts',
      'src/main/browser/mv3-extension/mv3-bridge-transport.ts',
      'src/main/ports/workspace-labels/localhost-worktree-label-proxy.ts',
      'src/main/runtime/rpc/transports/websocket/ws-transport.ts'
    ])
  })

  it('flags unguarded http/https/http2/new http.Server/WebSocketServer listeners', () => {
    const sources = new Map([
      [
        'src/main/example/raw-http.ts',
        `import http from 'node:http'\nexport const s = http.createServer(() => {})\n`
      ],
      [
        'src/main/example/aliased-https.ts',
        `import { createServer as mkTls } from 'node:https'\nexport const s = mkTls({}, () => {})\n`
      ],
      [
        'src/main/example/new-http-server.ts',
        `import http from 'node:http'\nexport const s = new http.Server(() => {})\n`
      ],
      [
        'src/main/example/http2-server.ts',
        `import http2 from 'node:http2'\nexport const s = http2.createServer(() => {})\n`
      ],
      [
        'src/main/example/http2-secure.ts',
        `import { createSecureServer } from 'node:http2'\nexport const s = createSecureServer({}, () => {})\n`
      ],
      [
        'src/main/example/raw-ws.ts',
        `import { WebSocketServer } from 'ws'\nexport const wss = new WebSocketServer({ noServer: true })\n`
      ],
      [
        'src/main/example/cjs-http.cjs',
        `const http = require('http')\nmodule.exports = http.createServer(() => {})\n`
      ]
    ])
    const report = evaluateLocalHttpServerSources(sources, new Map())
    expect(report.unguarded.map((entry) => entry.file)).toEqual([
      'src/main/example/aliased-https.ts',
      'src/main/example/cjs-http.cjs',
      'src/main/example/http2-secure.ts',
      'src/main/example/http2-server.ts',
      'src/main/example/new-http-server.ts',
      'src/main/example/raw-http.ts',
      'src/main/example/raw-ws.ts'
    ])
  })

  it('enforces PER-LISTENER guarding and catches mixed guarded+unguarded listeners in the same file', () => {
    const mixedHttpAndWs = `
      import http from 'node:http'
      import { WebSocketServer } from 'ws'
      import { createLocalHttpOriginGuardListener } from '../security/local-http-origin-guard'
      const s = http.createServer(createLocalHttpOriginGuardListener({ mode: 'strict-loopback' }, () => {}))
      export const wss = new WebSocketServer({ server: s })
    `
    const mixedTwoHttp = `
      import http from 'node:http'
      import { createLocalHttpOriginGuardListener } from '../security/local-http-origin-guard'
      export const safe = http.createServer(createLocalHttpOriginGuardListener({ mode: 'strict-loopback' }, () => {}))
      export const leaked = http.createServer((_req, res) => res.end('oops'))
    `
    const unguardedUpgrade = `
      import http from 'node:http'
      import { createLocalHttpOriginGuardListener } from '../security/local-http-origin-guard'
      const s = http.createServer(createLocalHttpOriginGuardListener({ mode: 'strict-loopback' }, () => {}))
      s.on('upgrade', (_req, socket) => socket.end())
    `
    const partialTernary = `
      import http from 'node:http'
      import { createLocalHttpOriginGuardListener } from '../security/local-http-origin-guard'
      const guarded = createLocalHttpOriginGuardListener({ mode: 'strict-loopback' }, () => {})
      export const s = http.createServer(process.env.X ? guarded : (_req, res) => res.end())
    `
    const report = evaluateLocalHttpServerSources(
      new Map([
        ['src/main/example/mixed-http-ws.ts', mixedHttpAndWs],
        ['src/main/example/mixed-two-http.ts', mixedTwoHttp],
        ['src/main/example/unguarded-upgrade.ts', unguardedUpgrade],
        ['src/main/example/partial-ternary.ts', partialTernary]
      ]),
      new Map()
    )
    expect(report.unguarded).toEqual([
      {
        file: 'src/main/example/mixed-http-ws.ts',
        serverCalls: [{ kind: 'new WebSocketServer', line: 6, guarded: false }]
      },
      {
        file: 'src/main/example/mixed-two-http.ts',
        serverCalls: [{ kind: 'http.createServer', line: 5, guarded: false }]
      },
      {
        file: 'src/main/example/partial-ternary.ts',
        serverCalls: [{ kind: 'http.createServer', line: 5, guarded: false }]
      },
      {
        file: 'src/main/example/unguarded-upgrade.ts',
        serverCalls: [{ kind: 'http.createServer', line: 4, guarded: false }]
      }
    ])
  })

  it('ignores node:net TCP/IPC createServer and test files', () => {
    const sources = new Map([
      [
        'src/main/example/ipc-socket.ts',
        `import { createServer } from 'node:net'\nexport const s = createServer(() => {})\n`
      ],
      [
        'src/main/example/http.test.ts',
        `import { createServer } from 'node:http'\nexport const s = createServer(() => {})\n`
      ]
    ])
    const report = evaluateLocalHttpServerSources(sources, new Map())
    expect(report.unguarded).toEqual([])
    expect(report.guarded).toEqual([])
  })

  it('accepts per-listener guarded http/http2/new Server/WS listeners and flags stale allowlist entries', () => {
    const guardedSource = `
      import http from 'node:http'
      import http2 from 'node:http2'
      import { WebSocketServer } from 'ws'
      import { createLocalHttpOriginGuardListener, createLocalWsVerifyClient } from '../security/local-http-origin-guard'
      export const s1 = new http.Server(createLocalHttpOriginGuardListener({ mode: 'strict-loopback' }, () => {}))
      export const s2 = http2.createServer(createLocalHttpOriginGuardListener({ mode: 'strict-loopback' }, () => {}))
      export const wss = new WebSocketServer({ server: s1, verifyClient: createLocalWsVerifyClient({ mode: 'paired-browser' }) })
    `
    expect(inspectLocalHttpServerSource('src/main/example/safe.ts', guardedSource)).toEqual({
      serverCalls: [
        { kind: 'new http.Server', line: 6, guarded: true },
        { kind: 'http2.createServer', line: 7, guarded: true },
        { kind: 'new WebSocketServer', line: 8, guarded: true }
      ],
      unguardedCalls: [],
      usesSharedGuard: true
    })

    const allowlist = new Map([
      ['src/main/example/safe.ts', 'Previously allowlisted before migration'],
      ['src/main/example/deleted.ts', 'Removed server']
    ])
    const report = evaluateLocalHttpServerSources(
      new Map([['src/main/example/safe.ts', guardedSource]]),
      allowlist
    )
    expect(report.unguarded).toEqual([])
    expect(report.guarded.map((entry) => entry.file)).toEqual(['src/main/example/safe.ts'])
    expect(report.staleAllowlist).toEqual([
      'src/main/example/deleted.ts',
      'src/main/example/safe.ts'
    ])
    expect(AUDITED_LOCAL_HTTP_SERVER_ALLOWLIST.size).toBeGreaterThan(0)
  })
})
