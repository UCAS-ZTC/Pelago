// Regression tests for Issue 4-Error & 5e: bot CLI commands accept transport-bound bot-cli auth when ORCA_AGENT_SESSION_ID is absent, while failing closed when unauthenticated.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ORCA_AGENT_SESSION_ID_ENV } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { BOT_COMPOSIO_HANDLERS } from './bot-composio'
import { BOT_CONNECTORS_HANDLERS } from './bot-connectors'
import { BOT_CREATE_HANDLERS } from './bot-create'
import { BOT_GOOGLE_SETUP_HANDLERS } from './bot-google-setup'
import { BOT_IMPORT_HANDLERS } from './bot-import'
import { hasBotCliTransportAuth, requireBotChatCaller } from './bot-chat-caller'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

beforeEach(() => {
  vi.stubEnv(ORCA_AGENT_SESSION_ID_ENV, '')
  vi.stubEnv('ORCA_USER_DATA_PATH', '')
  vi.stubEnv('ORCA_RUNTIME_SOURCE_PROFILE_PATH', '')
  vi.stubEnv('ORCA_STRUCTURED_SESSION', '')
  vi.stubEnv('ORCA_BOT_TOOLS_TOKEN', '')
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('bot chat CLI transport auth resolution (Issue 4-Error / 5e)', () => {
  it('fails closed on CLI when neither ORCA_AGENT_SESSION_ID nor bot-cli transport auth is present', async () => {
    expect(hasBotCliTransportAuth()).toBe(false)
    expect(() => requireBotChatCaller()).toThrow("Run this from a bot's chat.")

    const call = vi.fn()
    const baseCtx = {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: mock client verifying call is never reached.
      client: { call } as never,
      cwd: '/',
      json: true,
      rawArgs: []
    }

    await expect(
      BOT_CONNECTORS_HANDLERS['bot connectors']({ ...baseCtx, flags: new Map() })
    ).rejects.toThrow("Run this from a bot's chat.")
    await expect(
      BOT_COMPOSIO_HANDLERS['bot composio setup']({ ...baseCtx, flags: new Map() })
    ).rejects.toThrow("Run this from a bot's chat.")
    await expect(
      BOT_CREATE_HANDLERS['bot create']({
        ...baseCtx,
        flags: new Map<string, string | boolean>([
          ['offer', true],
          ['name', 'Ops'],
          ['purpose', 'Handles ops.']
        ])
      })
    ).rejects.toThrow("Run this from a bot's chat.")
    await expect(
      BOT_GOOGLE_SETUP_HANDLERS['bot google-setup show']({ ...baseCtx, flags: new Map() })
    ).rejects.toThrow("Run this from a bot's chat.")
    await expect(
      BOT_IMPORT_HANDLERS['bot import plan']({
        ...baseCtx,
        flags: new Map([['file', '/tmp/plan.json']])
      })
    ).rejects.toThrow("Run this from a bot's chat.")
    expect(call).not.toHaveBeenCalled()
  })

  it('allows RPC invocation without callerSessionId when bot-cli-sessions profile is active (Antigravity case)', async () => {
    const profileDir = join(makeTempDir('pelago-botcli-'), 'bot-cli-sessions', 'abc123')
    vi.stubEnv('ORCA_USER_DATA_PATH', profileDir)
    expect(hasBotCliTransportAuth()).toBe(true)
    expect(requireBotChatCaller()).toEqual({})

    const calls: { method: string; params: unknown }[] = []
    const client = {
      call: async (method: string, params: unknown) => {
        calls.push({ method, params })
        if (method === 'bots.connectors') {
          return { result: { bot: 'Chief', services: [], workspaces: [] } }
        }
        if (method === 'bots.composio.setup') {
          return { result: { card: null, message: 'ok' } }
        }
        if (method === 'bots.createOffer') {
          return { result: { offered: true, message: 'offered' } }
        }
        if (method === 'bots.googleSetup.read') {
          return { result: { run: null } }
        }
        return { result: { message: 'ok' } }
      }
    }
    const baseCtx = {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stub RuntimeClient.
      client: client as never,
      cwd: '/',
      json: true,
      rawArgs: []
    }

    await BOT_CONNECTORS_HANDLERS['bot connectors']({ ...baseCtx, flags: new Map() })
    await BOT_COMPOSIO_HANDLERS['bot composio setup']({ ...baseCtx, flags: new Map() })
    await BOT_CREATE_HANDLERS['bot create']({
      ...baseCtx,
      flags: new Map<string, string | boolean>([
        ['offer', true],
        ['name', 'Ops'],
        ['purpose', 'Handles ops.']
      ])
    })
    await BOT_GOOGLE_SETUP_HANDLERS['bot google-setup show']({ ...baseCtx, flags: new Map() })

    expect(calls).toEqual([
      { method: 'bots.connectors', params: {} },
      { method: 'bots.composio.setup', params: {} },
      {
        method: 'bots.createOffer',
        params: { name: 'Ops', purpose: 'Handles ops.' }
      },
      { method: 'bots.googleSetup.read', params: {} }
    ])
  })

  it('detects bot-cli auth from runtime metadata token prefix even outside bot-cli-sessions path', () => {
    const customDir = makeTempDir('pelago-meta-')
    writeFileSync(
      join(customDir, 'orca-runtime.json'),
      JSON.stringify({ authToken: ['orca', 'botcli', 'testtoken'].join('_') }),
      'utf8'
    )
    vi.stubEnv('ORCA_USER_DATA_PATH', customDir)
    expect(hasBotCliTransportAuth()).toBe(true)
    expect(requireBotChatCaller()).toEqual({})

    // Owner metadata token must NOT count as bot-cli transport auth.
    writeFileSync(
      join(customDir, 'orca-runtime.json'),
      JSON.stringify({ authToken: 'owner-desktop-token-123' }),
      'utf8'
    )
    expect(hasBotCliTransportAuth()).toBe(false)
  })
})
