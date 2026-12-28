import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { createDirectStreamResetRetry } from '../pelago-direct/pelago-direct-stream-reset-retry'
import { ModelFabricInProcessError } from './model-fabric-inprocess-body'
import type { ModelFabricIrRequest } from './model-fabric-ir-types'
import type { UpstreamFetchFn } from './model-fabric-pinned-fetch'
import {
  createModelFabricProviderStore,
  type ModelFabricProviderStore
} from './model-fabric-provider-store'
import { ModelFabricRuntimeService } from './model-fabric-runtime-service'

const tempDirs: string[] = []

function makeStore(): ModelFabricProviderStore {
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(plain, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8'),
    describeProtectionGap: () => null
  })
  const dir = mkdtempSync(join(tmpdir(), 'pelago-mf-upcode-'))
  tempDirs.push(dir)
  return createModelFabricProviderStore({ dataDir: dir })
}

const STREAM_IR: ModelFabricIrRequest = {
  model: 'm1',
  system: ['Be brief.'],
  messages: [{ role: 'user', parts: [{ kind: 'text', text: 'hi' }] }],
  tools: [],
  stream: true
}

const TEST_SECRET = ['sk', 'test', 'upcode', '1111'].join('-')

async function seedProvider(store: ModelFabricProviderStore, withKey = true): Promise<void> {
  await store.upsertProvider({
    id: 'p-test',
    presetId: 'custom',
    label: 'Test Provider',
    protocol: 'openai-chat',
    baseUrl: 'https://api.example.com/v1',
    authHeaderMode: 'bearer',
    enabled: true,
    models: [{ id: 'm1', enabled: true }]
  })
  if (withKey) {
    await store.addProviderKey('p-test', { label: 'k1', secret: TEST_SECRET })
  }
}

async function captureStreamError(
  store: ModelFabricProviderStore,
  fetchUpstream: UpstreamFetchFn
): Promise<ModelFabricInProcessError> {
  const svc = new ModelFabricRuntimeService(store, { fetchUpstream })
  try {
    await svc.streamIr(
      {
        sessionId: 's-err',
        agent: 'pelago-direct',
        selection: { providerId: 'p-test', modelId: 'm1' }
      },
      STREAM_IR
    )
    throw new Error('Expected streamIr to reject')
  } catch (error) {
    expect(error).toBeInstanceOf(ModelFabricInProcessError)
    return error as ModelFabricInProcessError
  } finally {
    svc.close()
  }
}

afterEach(() => {
  _resetSecretStoreForTests()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('in-process upstream error classification vs direct retry', () => {
  it('tags connection refused and DNS failures as upstream_network_error and retries with dropped-connection copy', async () => {
    const store = makeStore()
    await seedProvider(store, true)

    const connRefusedCause = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:11434'), {
      code: 'ECONNREFUSED'
    })
    const connErr = await captureStreamError(store, async () => {
      throw new TypeError('fetch failed', { cause: connRefusedCause })
    })
    expect(connErr.status).toBe(502)
    expect(connErr.code).toBe('upstream_network_error')

    const emitNotice = vi.fn()
    const retry = createDirectStreamResetRetry({
      signal: new AbortController().signal,
      emitNotice,
      delayMs: 0
    })
    expect(await retry.retryGatewayError(connErr)).toBe(true)
    expect(emitNotice).toHaveBeenCalledWith(
      'Model connection dropped before a reply arrived; trying again (1/2).'
    )

    const dnsFailure = Object.assign(new Error('getaddrinfo ENOTFOUND api.invalid.example'), {
      code: 'ENOTFOUND'
    })
    const dnsErr = await captureStreamError(store, async () => {
      throw dnsFailure
    })
    expect(dnsErr.status).toBe(502)
    expect(dnsErr.code).toBe('upstream_network_error')
    expect(await retry.retryGatewayError(dnsErr)).toBe(true)
    expect(emitNotice).toHaveBeenLastCalledWith(
      'Model connection dropped before a reply arrived; trying again (2/2).'
    )
  })

  it('tags missing API keys as no_active_keys and never retries them', async () => {
    const storeWithoutKey = makeStore()
    await seedProvider(storeWithoutKey, false)

    const grantErr = await captureStreamError(storeWithoutKey, async () => {
      throw new Error('fetch should not run without keys')
    })
    expect(grantErr.code).toBe('no_active_keys')
    expect(grantErr.message).toContain('no active API keys')

    const emitNotice = vi.fn()
    const retry = createDirectStreamResetRetry({
      signal: new AbortController().signal,
      emitNotice,
      delayMs: 0
    })
    expect(await retry.retryGatewayError(grantErr)).toBe(false)
    expect(emitNotice).not.toHaveBeenCalled()

    const storeWithKey = makeStore()
    await seedProvider(storeWithKey, true)
    const dispatchNoKeyErr = await captureStreamError(storeWithKey, async () => {
      throw new Error('Provider "Test Provider" has no active API keys configured.')
    })
    expect(dispatchNoKeyErr.code).toBe('no_active_keys')
    expect(await retry.retryGatewayError(dispatchNoKeyErr)).toBe(false)
    expect(emitNotice).not.toHaveBeenCalled()
  })

  it('tags 30s connect and proxy timeouts as upstream_timeout and tries again without blaming the service', async () => {
    const store = makeStore()
    await seedProvider(store, true)

    const connectTimeoutErr = await captureStreamError(store, async () => {
      throw new Error('Upstream connection timed out after 30000ms.')
    })
    expect(connectTimeoutErr.status).toBe(502)
    expect(connectTimeoutErr.code).toBe('upstream_timeout')
    expect(connectTimeoutErr.message).toContain('timed out after 30000ms')

    const wrappedTimeoutErr = await captureStreamError(store, async () => {
      throw new TypeError('fetch failed', {
        cause: Object.assign(new Error('connect timeout'), { code: 'UND_ERR_CONNECT_TIMEOUT' })
      })
    })
    expect(wrappedTimeoutErr.code).toBe('upstream_timeout')

    const emitNotice = vi.fn()
    const retry = createDirectStreamResetRetry({
      signal: new AbortController().signal,
      emitNotice,
      delayMs: 0
    })
    expect(await retry.retryGatewayError(connectTimeoutErr)).toBe(true)
    expect(await retry.retryGatewayError(wrappedTimeoutErr)).toBe(true)
    expect(emitNotice).not.toHaveBeenCalledWith(expect.stringContaining('busy'))
  })

  it('keeps genuine upstream HTTP 502 and 503 responses untagged and retried as service busy', async () => {
    const store = makeStore()
    await seedProvider(store, true)

    const upstream502 = await captureStreamError(
      store,
      async () => new Response('Bad Gateway', { status: 502 })
    )
    expect(upstream502.status).toBe(502)
    expect(upstream502.code).toBeUndefined()

    const upstream503 = await captureStreamError(
      store,
      async () => new Response('Service Unavailable', { status: 503 })
    )
    expect(upstream503.status).toBe(503)
    expect(upstream503.code).toBeUndefined()

    const emitNotice = vi.fn()
    const retry = createDirectStreamResetRetry({
      signal: new AbortController().signal,
      emitNotice,
      delayMs: 0
    })
    expect(await retry.retryGatewayError(upstream502)).toBe(true)
    expect(emitNotice).toHaveBeenLastCalledWith(
      'The model service is busy (HTTP 502); trying again (1/2).'
    )
    expect(await retry.retryGatewayError(upstream503)).toBe(true)
    expect(emitNotice).toHaveBeenLastCalledWith(
      'The model service is busy (HTTP 503); trying again (2/2).'
    )
  })
})
