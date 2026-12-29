import { describe, expect, it } from 'vitest'
import { buildHarnessModelFabricEnv } from '../../../model-fabric/model-fabric-harness-env'
import type { StructuredAgentLaunchResolver } from '../../../runtime/agent-session/launch/structured-agent-launch-composition'
import { openCodexThread } from '../threads/codex-structured-thread-open'
import { type ManagedLaunch, withManagedCodexProvider } from './codex-managed-provider'

const managed = buildHarnessModelFabricEnv({
  agent: 'codex',
  upstreamProtocol: 'openai-chat',
  gatewayBaseUrl: 'http://127.0.0.1:45678',
  token: 'pmf_tok',
  onRejected: () => {}
}).env

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the wrapper only hands it on.
const REQUEST = {} as Parameters<StructuredAgentLaunchResolver<ManagedLaunch>>[0]
const COMPOSED = { cwd: '/w', envToDelete: [], commandEnv: {} }

describe('a Codex chat on a model of the Model Routing Center', () => {
  it('names the gateway as a provider of its own, after the user arguments, without the key', async () => {
    const launch = await withManagedCodexProvider<ManagedLaunch>(async () => ({
      args: ['-c', 'model_provider=other', 'app-server'],
      env: managed,
      ...COMPOSED
    }))(REQUEST)
    expect(launch.args).toEqual([
      '-c',
      'model_provider=other',
      '-c',
      'model_providers.pelago={name="Pelago",base_url="http://127.0.0.1:45678/v1",env_key="OPENAI_API_KEY",wire_api="responses"}',
      '-c',
      'model_provider=pelago',
      'app-server'
    ])
    expect(launch.args.join(' ')).not.toContain('pmf_tok')
    // A forced login method makes Codex end a ChatGPT login it finds.
    expect(launch.args.join(' ')).not.toContain('forced_login_method')
    expect(launch.modelProvider).toBe('pelago')
  })

  it('leaves a chat on the Codex login as it is', async () => {
    const launch = {
      args: ['app-server'],
      env: { OPENAI_BASE_URL: 'https://proxy.example.com/v1' },
      ...COMPOSED
    }
    expect(await withManagedCodexProvider<ManagedLaunch>(async () => launch)(REQUEST)).toBe(launch)
  })

  it('resumes a thread saved with another provider on this one', async () => {
    const sent: { method: string; params: Record<string, unknown> }[] = []
    const connection = {
      request: async (method: string, params: Record<string, unknown>) => {
        sent.push({ method, params })
        return { thread: { id: 't1', turns: [] }, model: 'group/gm' }
      }
    }
    const open = (modelProvider?: string) =>
      openCodexThread(
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only `request` is used.
        connection as never,
        { cwd: '/w', resumeThreadId: 't1', model: 'group/gm', ...(modelProvider ? { modelProvider } : {}) },
        null
      ).catch(() => null)
    await open('pelago')
    await open()
    expect(sent[0]).toMatchObject({
      method: 'thread/resume',
      params: { model: 'group/gm', modelProvider: 'pelago' }
    })
    expect(sent[1]!.params).not.toHaveProperty('modelProvider')
    expect(sent[1]!.params).not.toHaveProperty('model')
  })
})
