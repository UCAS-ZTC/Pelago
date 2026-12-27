import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatBotConnectors } from '../../../../shared/bots/bot-connectors-view'
import type { RpcContext } from '../core'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'
import { resolveBotSessionIdFromRpcContext } from './bots-caller-gates'
import { BOT_CONNECTORS_METHOD } from './bots-connectors'

vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  hostname: () => 'm4-air'
}))
const gh = vi.hoisted((): { error: Error } => ({
  error: Object.assign(new Error('Command failed: gh auth token'), {
    stderr: 'no oauth token found for github.com\n',
    code: 1
  })
}))
vi.mock('../../../git/command-runner/hosted-cli/gh-exec-file', () => ({
  ghExecFileAsync: async () => {
    throw gh.error
  }
}))
vi.mock('../../../bots/bot-session-tabs', () => ({
  botOfSession: () => ({ name: 'Ada', github: {}, slack: null, linear: null, google: false })
}))
vi.mock('../../../google/google-connect-slot', () => ({ resolveGoogleConnect: async () => null }))
vi.mock('./connector-act', () => ({
  CONNECTOR_ACT_METHOD: { handler: async () => ({ ok: false, message: 'Not connected.' }) }
}))

async function gitHubLine(servesWithoutWindow: boolean): Promise<string | undefined> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the method reads only these runtime members.
  const context = {
    caller: { kind: 'desktop' },
    runtime: {
      bots: { assertEnabled: () => {} },
      linearStatus: async () => ({ connected: true }),
      servesWithoutWindow: () => servesWithoutWindow
    }
  } as unknown as RpcContext
  const view = await BOT_CONNECTORS_METHOD.handler({ callerSessionId: 'chat-1' }, context)
  return formatBotConnectors(view).split('\n')[0]
}

afterEach(() => {
  vi.useRealTimers()
})

describe('pelago bot connectors', () => {
  it('names the computer gh is signed out on, unless it is the one with Pelago open', async () => {
    expect(await gitHubLine(true)).toBe(
      'GitHub CLI access (active commands): `gh`, as your owner. gh is signed out on m4-air. Ask your owner to run `gh auth login` on m4-air.'
    )
    expect(await gitHubLine(false)).toBe(
      'GitHub CLI access (active commands): `gh`, as your owner. gh is signed out on this computer. Ask your owner to run `gh auth login` here.'
    )
  })

  it("doesn't call gh signed out when its read timed out", async () => {
    vi.useFakeTimers()
    vi.advanceTimersByTime(60_000)
    gh.error = Object.assign(new Error('Command failed: gh auth token'), {
      killed: true,
      signal: 'SIGTERM',
      stderr: ''
    })
    expect(await gitHubLine(false)).toBe(
      "GitHub CLI access (active commands): `gh`, as your owner. Pelago couldn't read gh's sign-in on this computer; `gh auth status` shows it."
    )
  })

  it('succeeds via transport-bound bot-cli session auth when callerSessionId is absent (Antigravity case) and fails closed on unauthenticated or mismatched calls', async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal runtime stub for bots.connectors.
    const makeCtx = (pairedDeviceId?: string) =>
      ({
        caller: { kind: 'local-cli' },
        ...(pairedDeviceId ? { pairedDeviceId } : {}),
        runtime: {
          bots: { assertEnabled: () => {} },
          linearStatus: async () => ({ connected: false }),
          servesWithoutWindow: () => false
        }
      }) as unknown as RpcContext

    // 1. Transport-bound session auth without callerSessionId -> succeeds!
    const transportCtx = makeCtx()
    attachBotCliAuthToContext(transportCtx, { kind: 'session', sessionId: 'sess-agy-chief' })
    const view = await BOT_CONNECTORS_METHOD.handler({}, transportCtx)
    expect(view.bot).toBe('Ada')

    // 2. Matching explicit callerSessionId -> succeeds!
    expect(resolveBotSessionIdFromRpcContext(transportCtx, 'sess-agy-chief')).toBe('sess-agy-chief')

    // 3. Mismatched callerSessionId -> fails closed (anti-spoofing)!
    await expect(
      BOT_CONNECTORS_METHOD.handler({ callerSessionId: 'sess-other-bot' }, transportCtx)
    ).rejects.toThrow('callerSessionId does not match the authenticated bot session.')

    // 4. shared-tool-process bot-cli auth -> fails closed!
    const sharedProcCtx = makeCtx()
    attachBotCliAuthToContext(sharedProcCtx, { kind: 'shared-tool-process', sessionId: null })
    await expect(BOT_CONNECTORS_METHOD.handler({}, sharedProcCtx)).rejects.toThrow(
      "Run this from a bot's chat."
    )

    // 5. Unauthenticated (no botCliAuth & no callerSessionId) -> fails closed!
    const unauthCtx = makeCtx()
    await expect(BOT_CONNECTORS_METHOD.handler({}, unauthCtx)).rejects.toThrow(
      "Run this from a bot's chat."
    )

    // 6. Paired device -> fails closed even with callerSessionId!
    const pairedCtx = makeCtx('device-remote-1')
    await expect(
      BOT_CONNECTORS_METHOD.handler({ callerSessionId: 'chat-1' }, pairedCtx)
    ).rejects.toThrow("Run this from a bot's chat.")

    // 7. Plugin caller -> fails closed even with explicit callerSessionId!
    const pluginCtx = {
      ...makeCtx(),
      plugin: { id: 'third-party-plugin' }
    } as unknown as RpcContext
    await expect(
      BOT_CONNECTORS_METHOD.handler({ callerSessionId: 'chat-1' }, pluginCtx)
    ).rejects.toThrow("Run this from a bot's chat.")
    expect(() => resolveBotSessionIdFromRpcContext(pluginCtx, 'chat-1')).toThrow(
      "Run this from a bot's chat."
    )

    // 8. Browser-paired caller -> fails closed even with explicit callerSessionId!
    const browserCtx = {
      ...makeCtx(),
      caller: { kind: 'paired-device', deviceId: 'web-1', agent: false },
      callerScope: { kind: 'runtime-paired', browser: true }
    } as unknown as RpcContext
    await expect(
      BOT_CONNECTORS_METHOD.handler({ callerSessionId: 'chat-1' }, browserCtx)
    ).rejects.toThrow("Run this from a bot's chat.")

    // 9. Missing caller identity -> fails closed even with explicit callerSessionId!
    const callerlessCtx = {
      runtime: makeCtx().runtime
    } as unknown as RpcContext
    await expect(
      BOT_CONNECTORS_METHOD.handler({ callerSessionId: 'chat-1' }, callerlessCtx)
    ).rejects.toThrow("Run this from a bot's chat.")
  })
})
