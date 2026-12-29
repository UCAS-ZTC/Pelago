import { describe, expect, it } from 'vitest'
import { CodexAppServerRequestError } from '../../app-server/codex-app-server-request-error'
import { codexProviderHandleLink } from '../acquisition/codex-structured-owner-identity'
import { appendAgentSessionProviderHandleLink } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { openCodexThread } from './codex-structured-thread-open'

type Sent = { method: string; params: Record<string, unknown> }

/** Answers as codex-cli 0.180 does: a saved thread keeps its provider, a fork may take another. */
function codexWith(saved: { provider: string; configured: readonly string[]; missingInData?: boolean }) {
  const sent: Sent[] = []
  const request = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
    sent.push({ method, params })
    if (method === 'thread/resume') {
      if (params.modelProvider !== undefined && params.modelProvider !== saved.provider) {
        throw new CodexAppServerRequestError(
          method,
          -32600,
          `failed to load configuration: Cannot change this thread's model provider from \`${saved.provider}\` to \`${String(params.modelProvider)}\` on resume.`
        )
      }
      if (!saved.configured.includes(saved.provider)) {
        throw new CodexAppServerRequestError(
          method,
          -32600,
          `This chat uses model provider \u201c${saved.provider}\u201d, which is no longer configured. Restore this provider\u2019s configuration to continue.`,
          undefined,
          saved.missingInData === false
            ? undefined
            : { type: 'modelProviderNotConfigured', modelProvider: saved.provider }
        )
      }
      return { thread: { id: 't1', turns: [] }, modelProvider: saved.provider, model: 'old-model' }
    }
    if (method === 'thread/fork') {
      return {
        thread: { id: 't2', turns: [], historyMode: 'paginated' },
        modelProvider: params.modelProvider ?? 'openai',
        model: params.model ?? 'config-default'
      }
    }
    return {}
  }
  const open = (launch: { model?: string; modelProvider?: string }) =>
    openCodexThread(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only `request` is used.
      { request } as never,
      { cwd: '/w', resumeThreadId: 't1', ...launch },
      null
    )
  return { sent, open }
}

describe('a Codex chat whose employee moved to another model provider', () => {
  it('goes on in a fork when the saved thread still opens on the Codex login', async () => {
    const codex = codexWith({ provider: 'openai', configured: ['openai', 'pelago'] })
    const opened = await codex.open({ model: 'group/gm', modelProvider: 'pelago' })
    expect(codex.sent.map((call) => call.method)).toEqual([
      'thread/resume',
      'thread/fork',
      'thread/unsubscribe'
    ])
    expect(codex.sent[0]!.params).not.toHaveProperty('modelProvider')
    expect(codex.sent[1]!.params).toMatchObject({
      threadId: 't1',
      cwd: '/w',
      model: 'group/gm',
      modelProvider: 'pelago',
      excludeTurns: true
    })
    expect(opened).toMatchObject({ threadId: 't2', forkedFromThreadId: 't1', model: 'group/gm' })
    expect(opened).not.toHaveProperty('supersededThreadId')
  })

  it.each([true, false])(
    'goes on in a fork when it moves back to the Codex login (reason in data: %s)',
    async (missingInData) => {
      const codex = codexWith({ provider: 'pelago', configured: ['openai'], missingInData })
      const opened = await codex.open({ model: 'gpt-6' })
      expect(codex.sent.map((call) => call.method)).toEqual(['thread/resume', 'thread/fork'])
      expect(codex.sent[1]!.params).not.toHaveProperty('modelProvider')
      expect(opened).toMatchObject({ threadId: 't2', forkedFromThreadId: 't1' })
    }
  )

  it('resumes the thread itself while the provider stays the same', async () => {
    const managed = codexWith({ provider: 'pelago', configured: ['pelago'] })
    // The answer still says "old-model", as it does for a thread that is open already: each turn names the new one.
    expect(await managed.open({ model: 'group/gm', modelProvider: 'pelago' })).toMatchObject({
      threadId: 't1',
      model: 'group/gm'
    })
    expect(managed.sent[0]!.params).toMatchObject({ model: 'group/gm' })
    const login = codexWith({ provider: 'openai', configured: ['openai'] })
    expect(await login.open({})).toMatchObject({ threadId: 't1' })
    expect([...managed.sent, ...login.sent].map((call) => call.method)).toEqual([
      'thread/resume',
      'thread/resume'
    ])
  })

  it("keeps the model Codex reports for a chat on Codex's own login", async () => {
    const own = codexWith({ provider: 'openai', configured: ['openai'] })
    expect(await own.open({ model: 'gpt-x' })).toMatchObject({ threadId: 't1', model: 'old-model' })
  })
  it('leaves a provider the user took out of their own Codex settings to them', async () => {
    const codex = codexWith({ provider: 'corp', configured: ['openai'] })
    await expect(codex.open({})).rejects.toThrow('no longer configured')
    expect(codex.sent.map((call) => call.method)).toEqual(['thread/resume'])
  })

  it('is written into the chat as a fork of the thread before it', () => {
    const first = codexProviderHandleLink({ threadId: 't1', resumed: false, fence: 1, observedAt: 1 })
    const moved = codexProviderHandleLink({
      threadId: 't2',
      resumed: false,
      forkedFromThreadId: 't1',
      fence: 2,
      observedAt: 2
    })
    const chain = appendAgentSessionProviderHandleLink([first], moved)
    expect(chain.map((link) => link.origin)).toEqual(['created', 'forked'])
  })
})
