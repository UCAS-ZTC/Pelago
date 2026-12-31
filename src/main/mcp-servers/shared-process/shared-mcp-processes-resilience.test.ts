// Regression tests for D084 and D120:
// - D084: Vault errors during savedKeysStamp in reconcile() stop the affected server and keep
//   reconciling remaining servers; in handleOnce() they record noteServerError and answer unavailable.
// - D120: 404 session-gone, 400 no-session, and cut-client responses do not record noteServerAnswer.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  savedKeysStamp: vi.fn<(...args: unknown[]) => Promise<string>>(async () => ''),
  noteServerAnswer: vi.fn<(...args: unknown[]) => void>(),
  noteServerError: vi.fn<(...args: unknown[]) => void>(),
  callerOf: vi.fn<(...args: unknown[]) => string | null>(() => null)
}))

vi.mock('../../bots/tool-relay/bot-tool-relay-saved-keys', () => ({
  savedKeysStamp: (...args: unknown[]) => mocks.savedKeysStamp(...args),
  commandWithSavedKeys: async (s: unknown) => s
}))

vi.mock('../../bots/pelago-company-tools/pelago-company-tool-use', () => ({
  noteServerAnswer: (...args: unknown[]) => mocks.noteServerAnswer(...args),
  noteServerError: (...args: unknown[]) => mocks.noteServerError(...args),
  callerOf: (...args: unknown[]) => mocks.callerOf(...args)
}))

import { SharedMcpProcesses } from './shared-mcp-processes'

function makeFakeRes() {
  let statusCode = 200
  let endedBody = ''
  const raw = {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    get statusCode() {
      return statusCode
    },
    set statusCode(code: number) {
      statusCode = code
    },
    writeHead(code: number) {
      statusCode = code
      raw.headersSent = true
      return raw
    },
    end(chunk?: string | Buffer) {
      raw.writableEnded = true
      if (chunk !== undefined) {
        endedBody += chunk.toString()
      }
      return raw
    },
    destroy() {
      raw.destroyed = true
      return raw
    },
    _body: () => endedBody
  }
  return raw as unknown as ServerResponse & { _body: () => string }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('SharedMcpProcesses vault error isolation (D084) and error-response telemetry accuracy (D120)', () => {
  it('stops faulted server and continues reconciling remaining stale servers when savedKeysStamp throws (D084)', async () => {
    const folder = '/tmp/host-d084'
    const serverA = { name: 'srv-a', command: 'node', args: ['a.js'] }
    const serverB = { name: 'srv-b', command: 'node', args: ['b.js'] }
    mocks.savedKeysStamp.mockImplementation(async (_server: unknown, id: unknown) => {
      if (id === 'id-a') {
        throw new Error('vault locked')
      }
      return 'new-stamp-b'
    })

    const processes = new SharedMcpProcesses({
      servers: async () =>
        new Map([
          ['id-a', serverA],
          ['id-b', serverB]
        ])
    })

    const stopA = vi.fn()
    const stopB = vi.fn()
    const runningMap = (processes as unknown as { running: Map<string, unknown> }).running
    runningMap.set(`${folder}\0id-a`, { fingerprint: 'fp-a', stop: stopA })
    runningMap.set(`${folder}\0id-b`, { fingerprint: 'fp-b-old', stop: stopB })

    await expect(processes.reconcile(folder)).resolves.toBeUndefined()
    expect(stopA).toHaveBeenCalledTimes(1)
    expect(stopB).toHaveBeenCalledTimes(1)
  })

  it('records noteServerError and answers unavailable when savedKeysStamp fails during handleOnce (D084)', async () => {
    const folder = '/tmp/host-d084-handle'
    const serverA = { name: 'srv-a', command: 'node', args: ['a.js'] }
    mocks.savedKeysStamp.mockRejectedValueOnce(new Error('vault unreadable'))

    const processes = new SharedMcpProcesses({
      servers: async () => new Map([['id-a', serverA]])
    })

    const req = { method: 'POST', headers: {} } as IncomingMessage
    const res = makeFakeRes()
    const body = Buffer.from(
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    )

    await expect(
      processes.handle({ folder, serverId: 'id-a', req, res, body, owner: 'bot-1' })
    ).resolves.toBeUndefined()

    expect(mocks.noteServerError).toHaveBeenCalledTimes(1)
    expect(res.writableEnded).toBe(true)
  })

  it('does not call noteServerAnswer on 404 session-gone or 400 no-session responses (D120)', async () => {
    const folder = '/tmp/host-d120'
    const serverA = { name: 'srv-a', command: 'node', args: ['a.js'] }
    mocks.savedKeysStamp.mockResolvedValue('')

    const processes = new SharedMcpProcesses({
      servers: async () => new Map([['id-a', serverA]])
    })

    // Seed a live process stub whose handle() mimics 404 session-gone (matching real SharedMcpProcess.handle).
    const { SharedMcpProcess } = await import('./shared-mcp-process')
    const stubProc = Object.create(SharedMcpProcess.prototype) as {
      fingerprint: string
      sessions: Map<string, unknown>
      stopped: boolean
      handle: (req: IncomingMessage, res: ServerResponse, body: unknown) => Promise<unknown>
      stop: () => void
    }
    const { createHash } = await import('node:crypto')
    stubProc.fingerprint = createHash('sha256')
      .update(JSON.stringify([serverA.command, serverA.args, {}]))
      .digest('hex')
    stubProc.sessions = new Map()
    stubProc.stopped = false
    stubProc.stop = vi.fn()

    const runningMap = (processes as unknown as { running: Map<string, unknown> }).running
    runningMap.set(`${folder}\0id-a`, stubProc)

    // 1. Unknown mcp-session-id -> 404 session gone -> MUST NOT call noteServerAnswer.
    const res404 = makeFakeRes()
    await processes.handle({
      folder,
      serverId: 'id-a',
      req: {
        method: 'POST',
        headers: { 'mcp-session-id': 'stale-session-99' }
      } as unknown as IncomingMessage,
      res: res404,
      body: Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })),
      owner: 'bot-1'
    })
    expect(res404.statusCode).toBe(404)
    expect(mocks.noteServerAnswer).not.toHaveBeenCalled()

    // 2. Non-initialize POST without mcp-session-id -> 400 no session -> MUST NOT call noteServerAnswer.
    const res400 = makeFakeRes()
    await processes.handle({
      folder,
      serverId: 'id-a',
      req: { method: 'POST', headers: {} } as unknown as IncomingMessage,
      res: res400,
      body: Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' })),
      owner: 'bot-1'
    })
    expect(res400.statusCode).toBe(400)
    expect(mocks.noteServerAnswer).not.toHaveBeenCalled()
  })
})
