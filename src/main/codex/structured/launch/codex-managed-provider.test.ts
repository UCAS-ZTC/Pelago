import { describe, expect, it } from 'vitest'
import { buildHarnessModelFabricEnv } from '../../../model-fabric/model-fabric-harness-env'
import type { StructuredAgentLaunchResolver } from '../../../runtime/agent-session/launch/structured-agent-launch-composition'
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
})
