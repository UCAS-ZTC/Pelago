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
      'src/main/ports/workspace-labels/localhost-worktree-label-proxy.ts',
      'src/main/runtime/rpc/transports/websocket/ws-transport.ts'
    ])
  })

  it('flags unguarded http.createServer, https.createServer, aliased imports, require, and WebSocketServer', () => {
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
      'src/main/example/raw-http.ts',
      'src/main/example/raw-ws.ts'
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

  it('accepts listeners wired to local-http-origin-guard and flags stale allowlist entries', () => {
    const guardedSource = `
      import { createServer } from 'node:http'
      import { createLocalHttpOriginGuardListener } from '../security/local-http-origin-guard'
      export const s = createServer(createLocalHttpOriginGuardListener({ mode: 'strict-loopback' }, () => {}))
    `
    expect(inspectLocalHttpServerSource('src/main/example/safe.ts', guardedSource)).toEqual({
      serverCalls: [{ kind: 'http.createServer', line: 4 }],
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
