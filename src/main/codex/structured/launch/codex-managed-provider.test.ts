import { describe, expect, it } from 'vitest'
import { buildHarnessModelFabricEnv } from '../../../model-fabric/model-fabric-harness-env'
import type { StructuredAgentLaunchResolver } from '../../../runtime/agent-session/launch/structured-agent-launch-composition'
import { isRemarkOnManagedModel, type ManagedLaunch, withManagedCodexProvider } from './codex-managed-provider'

const managed = buildHarnessModelFabricEnv({
  agent: 'codex',
  upstreamProtocol: 'openai-chat',
  gatewayBaseUrl: 'http://127.0.0.1:45678',
  token: 'pmf_tok',
  modelId: 'group/gm',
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
    expect(launch.model).toBe('group/gm')
  })

  it('keeps Codex\u2019s remarks on a model of the owner out of the chat, and only those', () => {
    const unknown = (model: string) =>
      `Model metadata for \`${model}\` not found. Defaulting to fallback metadata; this can degrade performance and cause issues.`
    expect(isRemarkOnManagedModel(unknown('group/gm'))).toBe(true)
    expect(
      isRemarkOnManagedModel(
        'This session was recorded with model `gpt-6` but is resuming with `group/gm`. Consider switching back to `gpt-6` as it may'
      )
    ).toBe(true)
    expect(isRemarkOnManagedModel(unknown('my-own'))).toBe(false)
    expect(isRemarkOnManagedModel('Your config has an unknown key.')).toBe(false)
  })

  it('leaves a chat on the Codex login as it is', async () => {
    const launch = {
      args: ['app-server'],
      env: { OPENAI_BASE_URL: 'https://proxy.example.com/v1' },
      ...COMPOSED
    }
    expect(await withManagedCodexProvider<ManagedLaunch>(async () => launch)(REQUEST)).toBe(launch)
  })
})
