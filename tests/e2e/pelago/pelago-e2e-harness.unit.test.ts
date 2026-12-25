// Unit & static contract tests for the formalized Pelago E2E verification harness.
import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { WebSocketServer } from 'ws'
import {
  buildIsolatedSandboxEnv,
  createCdpSession,
  createPelagoSandbox
} from './pelago-cdp-harness.mjs'
import {
  PELAGO_E2E_SUITES,
  parsePelagoSmokeArgs,
  runPelagoSmokeSuites
} from './run-pelago-smoke.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..')

describe('Pelago E2E harness isolation and static smoke suites', () => {
  it('isolates HOME/USERPROFILE/APPDATA/LOCALAPPDATA/ORCA_USER_DATA_PATH and strips ELECTRON_RUN_AS_NODE', () => {
    const sandbox = createPelagoSandbox({ locale: 'en', completedOnboarding: true })
    try {
      const { env } = buildIsolatedSandboxEnv(sandbox.sandboxRoot, 'en', {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1'
      })
      expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined()
      expect(env.ORCA_USER_DATA_PATH).toBe(sandbox.userDataDir)
      expect(env.HOME).toBe(sandbox.fakeHomeDir)
      expect(env.USERPROFILE).toBe(sandbox.fakeHomeDir)
      expect(env.APPDATA).toBe(sandbox.appDataDir)
      expect(env.LOCALAPPDATA).toBe(sandbox.localAppDataDir)
      expect(existsSync(sandbox.dataFile)).toBe(true)
    } finally {
      sandbox.cleanup()
    }
    expect(existsSync(sandbox.sandboxRoot)).toBe(false)
  })

  it('parses smoke runner CLI flags and rejects unknown suites or modes', () => {
    const parsed = parsePelagoSmokeArgs([
      '--suite',
      'drafts',
      '--mode',
      'static',
      '--locale',
      'en',
      '--port',
      '9333',
      '--json'
    ])
    expect(parsed).toMatchObject({
      suite: 'drafts',
      mode: 'static',
      locale: 'en',
      port: 9333,
      json: true
    })
    expect(() => parsePelagoSmokeArgs(['--suite', 'nonexistent'])).toThrow(/Unknown --suite/)
    expect(() => parsePelagoSmokeArgs(['--mode', 'invalid'])).toThrow(/Invalid --mode/)
    expect(Object.keys(PELAGO_E2E_SUITES)).toEqual(['onboarding', 'drafts', 'workspace', 'cli-brand'])
  })

  it('runs all 4 Pelago E2E smoke suites cleanly in static mode', async () => {
    const summary = await runPelagoSmokeSuites(
      parsePelagoSmokeArgs(['--suite', 'all', '--mode', 'static', '--locale', 'zh']),
      REPO_ROOT
    )
    expect(summary.ok).toBe(true)
    expect(summary.effectiveMode).toBe('static')
    expect(summary.results).toHaveLength(4)
    for (const result of summary.results) {
      expect(result.ok).toBe(true)
      expect(result.checks.length).toBeGreaterThan(0)
    }
  })

  it('rejects pending CDP requests immediately when the peer WebSocket closes unexpectedly', async () => {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 })
    await new Promise((resolve) => wss.once('listening', resolve))
    const addr = wss.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    wss.on('connection', (socket) => {
      socket.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as { id: number; method: string }
        if (msg.method === 'Runtime.enable' || msg.method === 'Page.enable') {
          socket.send(JSON.stringify({ id: msg.id, result: {} }))
          return
        }
        // Drop the socket mid-call without replying to prove pending promises never hang.
        socket.close(1011, 'simulated renderer crash')
      })
    })
    try {
      const cdp = await createCdpSession(`ws://127.0.0.1:${port}`)
      await expect(cdp.evaluate('1 + 1')).rejects.toThrow(/CDP WebSocket closed/)
      await expect(cdp.send('Runtime.evaluate', { expression: '2' })).rejects.toThrow(/not open/)
    } finally {
      await new Promise((resolve) => wss.close(() => resolve(undefined)))
    }
  })
})
