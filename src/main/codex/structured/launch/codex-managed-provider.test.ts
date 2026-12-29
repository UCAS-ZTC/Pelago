import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildHarnessModelFabricEnv } from '../../../model-fabric/model-fabric-harness-env'
import type { StructuredAgentLaunchResolver } from '../../../runtime/agent-session/launch/structured-agent-launch-composition'
import { resetCodexManagedCatalogCacheForTests } from './codex-managed-model-catalog-store'
import { isRemarkOnManagedModel, type ManagedLaunch, withManagedCodexProvider } from './codex-managed-provider'

const managed = (modelId = 'group/gm', providerId = 'acme') =>
  buildHarnessModelFabricEnv({
    agent: 'codex',
    upstreamProtocol: 'openai-chat',
    gatewayBaseUrl: 'http://127.0.0.1:45678',
    token: 'pmf_tok',
    providerId,
    modelId,
    onRejected: () => {}
  }).env

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the wrapper only hands it on.
const REQUEST = {} as Parameters<StructuredAgentLaunchResolver<ManagedLaunch>>[0]
const COMPOSED = { cwd: '/w', envToDelete: [], commandEnv: {} }
const tempDirs: string[] = []

afterEach(async () => {
  resetCodexManagedCatalogCacheForTests()
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('a Codex chat on a model of the Model Routing Center', () => {
  it('names the gateway as a provider of its own, after the user arguments, without the key', async () => {
    const launch = await withManagedCodexProvider<ManagedLaunch>(async () => ({
      args: ['-c', 'model_provider=other', 'app-server'],
      env: managed(),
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

  it('appends verified model_catalog_json after user arguments and before app-server, and tracks model switches', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'pelago-managed-prov-'))
    tempDirs.push(stateDir)
    let currentModel = 'model-a'
    const verifyCatalog = vi.fn(async () => ({ ok: true }))
    const resolve = withManagedCodexProvider<ManagedLaunch>(
      async () => ({
        command: '/usr/bin/codex',
        codexVersion: '0.180.0',
        args: ['-c', 'model_catalog_json="/user/old.json"', '-c', 'model_provider=other', 'app-server'],
        env: managed(currentModel),
        ...COMPOSED
      }),
      { stateDirectory: stateDir, verifyCatalog }
    )

    const first = await resolve(REQUEST)
    const appServerIdx = first.args.lastIndexOf('app-server')
    const catalogIdx = first.args.findLastIndex((arg) => arg.startsWith('model_catalog_json='))
    const userCatalogIdx = first.args.indexOf('model_catalog_json="/user/old.json"')
    expect(userCatalogIdx).toBeGreaterThan(-1)
    expect(catalogIdx).toBeGreaterThan(userCatalogIdx)
    expect(catalogIdx).toBeLessThan(appServerIdx)
    expect(first.args[catalogIdx - 1]).toBe('-c')
    expect(first.args.join(' ')).not.toContain('pmf_tok')

    currentModel = 'model-b'
    const switched = await resolve(REQUEST)
    const switchedCatalogArg = switched.args.findLast((arg) => arg.startsWith('model_catalog_json='))
    expect(switchedCatalogArg).toBeTruthy()
    expect(switchedCatalogArg).not.toBe(first.args[catalogIdx])
    expect(switched.model).toBe('model-b')
    expect(verifyCatalog).toHaveBeenCalledTimes(2)
  })

  it('omits model_catalog_json and keeps the chat usable when verification fails', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'pelago-managed-fail-'))
    tempDirs.push(stateDir)
    const warn = vi.fn()
    const launch = await withManagedCodexProvider<ManagedLaunch>(
      async () => ({
        command: '/usr/bin/codex',
        codexVersion: '0.180.0',
        args: ['app-server'],
        env: managed('group/gm'),
        ...COMPOSED
      }),
      {
        stateDirectory: stateDir,
        verifyCatalog: async () => ({ ok: false, reason: 'parse error' }),
        logger: { warn }
      }
    )(REQUEST)

    expect(launch.args.some((arg) => arg.startsWith('model_catalog_json='))).toBe(false)
    expect(launch.args).toContain('model_provider=pelago')
    expect(launch.args.at(-1)).toBe('app-server')
    expect(warn).toHaveBeenCalledTimes(1)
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

  it('leaves a chat on the Codex login as it is, without model_catalog_json', async () => {
    const stateDir = await mkdtemp(join(tmpdir(), 'pelago-managed-login-'))
    tempDirs.push(stateDir)
    const verifyCatalog = vi.fn(async () => ({ ok: true }))
    const launch = {
      command: '/usr/bin/codex',
      codexVersion: '0.180.0',
      args: ['app-server'],
      env: { OPENAI_BASE_URL: 'https://proxy.example.com/v1' },
      ...COMPOSED
    }
    const resolved = await withManagedCodexProvider<ManagedLaunch>(async () => launch, {
      stateDirectory: stateDir,
      verifyCatalog
    })(REQUEST)
    expect(resolved).toBe(launch)
    expect(resolved.args.join(' ')).not.toContain('model_catalog_json')
    expect(verifyCatalog).not.toHaveBeenCalled()
  })
})
