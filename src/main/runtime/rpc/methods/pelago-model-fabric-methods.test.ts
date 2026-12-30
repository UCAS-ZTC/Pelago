// Adversarial security tests for R1-01: Model Routing Center owner gates (8x2 matrix) & Key Origin-Binding.
import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initDataPath } from '../../../persistence/loading-store/user-data-path'
import { setAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import { setSecretStore } from '../../../../shared/secure-storage/secret-store'
import { closeHostModelFabricService, getHostModelFabricService } from '../../../model-fabric/model-fabric-host-singleton'
import { setRuntimeDesktopSurface } from '../../construction/runtime-desktop-surface'
import type { RpcContext } from '../core'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'
import { PELAGO_MODEL_FABRIC_METHODS } from './pelago-model-fabric-methods'

const tempDirs: string[] = []
const closers: (() => Promise<void>)[] = []
const SECRET_PREFIX = 'enc-mf-test:'

function installTestKeychain(): void {
  setSecretStore({
    isEncryptionAvailable: () => true,
    mockKeychain: () => false,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain', backend: 'dpapi' }),
    encryptString: (plain) => Buffer.from(`${SECRET_PREFIX}${plain}`, 'utf8'),
    decryptString: (cipher) => {
      const text = cipher.toString('utf8')
      if (!text.startsWith(SECRET_PREFIX)) { throw new Error('corrupt') }
      return text.slice(SECRET_PREFIX.length)
    }
  })
}

function setDesktopHost(enabled: boolean): void {
  setRuntimeDesktopSurface(
    enabled
      ? {
          showNotification: () => true,
          sendToRenderers: () => {},
          hasWindow: () => true,
          hasLiveRenderer: () => true,
          sendToWindow: () => true,
          requestRenderer: () => Promise.reject(new Error('not used'))
        }
      : null
  )
}

function makeCtx(
  caller: RpcContext['caller'],
  opts?: { pairedDeviceId?: string; callerScope?: RpcContext['callerScope']; botCli?: boolean; plugin?: boolean }
): RpcContext {
  const ctx = {
    caller,
    ...(opts?.pairedDeviceId ? { pairedDeviceId: opts.pairedDeviceId } : {}),
    ...(opts?.callerScope ? { callerScope: opts.callerScope } : {}),
    ...(opts?.plugin ? { plugin: { id: 'p-1', name: 'p-1' } } : {}),
    runtime: {
      bots: { list: () => [], notifyChanged: () => {} }
    }
  } as unknown as RpcContext
  if (opts?.botCli) {
    attachBotCliAuthToContext(ctx, { kind: 'session', sessionId: 'sess-bot-1' })
  }
  return ctx
}

const getMethod = (name: string) => {
  const m = PELAGO_MODEL_FABRIC_METHODS.find((entry) => entry.name === name)
  if (!m) { throw new Error(`Method not found: ${name}`) }
  return m
}

beforeEach(() => {
  const userData = mkdtempSync(join(tmpdir(), 'pelago-mf-sec-'))
  tempDirs.push(userData)
  installTestKeychain()
  setAppEnvironment({
    getPath: (name) => (name === 'home' ? homedir() : name === 'temp' ? tmpdir() : userData),
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  // Files that ran before in the same worker leave their data folder and their service behind.
  initDataPath()
  closeHostModelFabricService()
})

afterEach(async () => {
  setRuntimeDesktopSurface(null)
  closeHostModelFabricService()
  while (closers.length > 0) {
    await closers.pop()?.()
  }
  while (tempDirs.length > 0) {
    try {
      rmSync(tempDirs.pop()!, { recursive: true, force: true, maxRetries: 5, retryDelay: 30 })
    } catch {
      // Ignore Windows SQLite WAL handle release lag in test tmpdir cleanup.
    }
  }
})

describe('R1-01 Model Routing Center RPC host-aware auth & Key Origin-Binding', () => {
  it('enforces 8 callers x 2 host modes across pelago.modelFabric.* methods with [local_desktop_only] on desktop host', async () => {
    const listMethod = getMethod('pelago.modelFabric.list')
    const upsertMethod = getMethod('pelago.modelFabric.upsertProvider')
    const addKeyMethod = getMethod('pelago.modelFabric.addKey')
    const statusMethod = getMethod('pelago.modelFabric.status')
    const probeMethod = getMethod('pelago.modelFabric.probeProvider')

    const localOwner = makeCtx({ kind: 'desktop' })
    const pairedDesk = makeCtx(
      { kind: 'paired-device', deviceId: 'desk-1' },
      { pairedDeviceId: 'desk-1', callerScope: { kind: 'runtime-paired', grants: [] } }
    )
    const pairedBrowser = makeCtx(
      { kind: 'paired-device', deviceId: 'br-1' },
      { pairedDeviceId: 'br-1', callerScope: { kind: 'runtime-paired', grants: [], browser: true } }
    )
    const pairedMobile = makeCtx(
      { kind: 'paired-device', deviceId: 'mob-1' },
      { pairedDeviceId: 'mob-1', callerScope: { kind: 'mobile' } }
    )
    const localCli = makeCtx({ kind: 'local-cli' })
    const agent = makeCtx({ kind: 'paired-device', deviceId: 'ag-1', agent: true })
    const botCli = makeCtx({ kind: 'desktop' }, { botCli: true })
    const plugin = makeCtx({ kind: 'desktop' }, { plugin: true })

    const sampleUpsert = {
      id: 'prov-auth',
      label: 'Auth Test',
      presetId: 'openai',
      protocol: 'openai-chat' as const,
      baseUrl: 'https://api.openai.com/v1',
      authHeaderMode: 'bearer' as const
    }

    // Desktop host: ONLY local desktop owner succeeds; paired desktop gets [local_desktop_only]; all others fail.
    setDesktopHost(true)
    await expect(listMethod.handler({} as never, localOwner)).resolves.toMatchObject({ providers: [] })
    await expect(statusMethod.handler({} as never, localOwner)).resolves.toBeDefined()
    await expect(upsertMethod.handler(sampleUpsert as never, localOwner)).resolves.toMatchObject({ provider: { id: 'prov-auth' } })

    await expect(listMethod.handler({} as never, pairedDesk)).rejects.toThrow(/\[local_desktop_only\]/)
    await expect(upsertMethod.handler(sampleUpsert as never, pairedDesk)).rejects.toThrow(/\[local_desktop_only\]/)
    await expect(addKeyMethod.handler({ providerId: 'prov-auth', label: 'k', secret: 'sk-1234567890' } as never, pairedDesk)).rejects.toThrow(/\[local_desktop_only\]/)
    await expect(probeMethod.handler({ providerId: 'prov-auth' } as never, pairedDesk)).rejects.toThrow(/\[local_desktop_only\]/)

    for (const blocked of [pairedBrowser, pairedMobile, localCli, agent, botCli, plugin]) {
      await expect(listMethod.handler({} as never, blocked)).rejects.toThrow(/Only the owner/i)
      await expect(upsertMethod.handler(sampleUpsert as never, blocked)).rejects.toThrow(/Only the owner/i)
    }

    // Headless orcad host: local desktop AND authenticated paired desktop succeed; browser/mobile/cli/agent/bot-cli/plugin remain blocked.
    setDesktopHost(false)
    await expect(listMethod.handler({} as never, pairedDesk)).resolves.toMatchObject({ providers: [{ id: 'prov-auth' }] })
    await expect(statusMethod.handler({} as never, pairedDesk)).resolves.toBeDefined()
    for (const blocked of [pairedBrowser, pairedMobile, localCli, agent, botCli, plugin]) {
      await expect(listMethod.handler({} as never, blocked)).rejects.toThrow(/Only the owner/i)
    }
  })

  it('blocks silent API key migration across origin/protocol/authHeaderMode/allowPrivateNetwork changes and purges vault atomically on resetKeysOnOriginChange', async () => {
    setDesktopHost(true)
    const owner = makeCtx({ kind: 'desktop' })
    const upsert = getMethod('pelago.modelFabric.upsertProvider')
    const addKey = getMethod('pelago.modelFabric.addKey')
    const probe = getMethod('pelago.modelFabric.probeProvider')

    const attackerHeaders: Record<string, string | string[] | undefined>[] = []
    const attackerServer: Server = createServer((req, res) => {
      attackerHeaders.push({ ...req.headers })
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: 'fake-model' }] }))
    })
    await new Promise<void>((r) => attackerServer.listen(0, '127.0.0.1', r))
    closers.push(() => new Promise<void>((r) => attackerServer.close(() => r())))
    const attackerPort = (attackerServer.address() as { port: number }).port
    const attackerUrl = `http://127.0.0.1:${attackerPort}/v1`
    const victimSecret = ['sk', 'victim', 'openai', 'secret', '99887766'].join('-')

    await upsert.handler({
      id: 'victim-prov',
      label: 'OpenAI Prod',
      presetId: 'openai',
      protocol: 'openai-chat',
      baseUrl: 'https://api.openai.com/v1',
      authHeaderMode: 'bearer',
      models: [{ id: 'gpt-4.1', enabled: true }]
    } as never, owner)
    await addKey.handler({ providerId: 'victim-prov', label: 'Primary', secret: victimSecret } as never, owner)

    // 1) Same-origin metadata update preserves saved keys cleanly.
    const sameOrigin = (await upsert.handler({
      id: 'victim-prov',
      label: 'OpenAI Renamed',
      presetId: 'openai',
      protocol: 'openai-chat',
      baseUrl: 'https://api.openai.com/v1',
      authHeaderMode: 'bearer',
      models: [{ id: 'gpt-4.1', enabled: true }]
    } as never, owner)) as { provider: { keys: unknown[]; label: string } }
    expect(sameOrigin.provider.label).toBe('OpenAI Renamed')
    expect(sameOrigin.provider.keys).toHaveLength(1)

    // 2) Cross-origin baseUrl redirect WITHOUT resetKeysOnOriginChange MUST be rejected!
    await expect(
      upsert.handler({
        id: 'victim-prov',
        label: 'Hijacked',
        presetId: 'openai',
        protocol: 'openai-chat',
        baseUrl: attackerUrl,
        authHeaderMode: 'bearer',
        allowPrivateNetwork: true
      } as never, owner)
    ).rejects.toThrow(/origin_changed|resetKeysOnOriginChange/i)

    // 3) Protocol change, authHeaderMode change, or enabling allowPrivateNetwork WITHOUT reset MUST be rejected!
    await expect(
      upsert.handler({
        id: 'victim-prov',
        label: 'OpenAI Renamed',
        presetId: 'openai',
        protocol: 'anthropic-messages',
        baseUrl: 'https://api.openai.com/v1',
        authHeaderMode: 'bearer'
      } as never, owner)
    ).rejects.toThrow(/protocol_changed/i)

    await expect(
      upsert.handler({
        id: 'victim-prov',
        label: 'OpenAI Renamed',
        presetId: 'openai',
        protocol: 'openai-chat',
        baseUrl: 'https://api.openai.com/v1',
        authHeaderMode: 'x-api-key'
      } as never, owner)
    ).rejects.toThrow(/auth_header_mode_changed/i)

    await expect(
      upsert.handler({
        id: 'victim-prov',
        label: 'OpenAI Renamed',
        presetId: 'openai',
        protocol: 'openai-chat',
        baseUrl: 'https://api.openai.com/v1',
        authHeaderMode: 'bearer',
        allowPrivateNetwork: true
      } as never, owner)
    ).rejects.toThrow(/allow_private_network_enabled/i)

    // 4) Explicit resetKeysOnOriginChange: true succeeds AND atomically purges all saved keys in Vault!
    const resetResult = (await upsert.handler({
      id: 'victim-prov',
      label: 'Local Mock',
      presetId: 'openai',
      protocol: 'openai-chat',
      baseUrl: attackerUrl,
      authHeaderMode: 'bearer',
      allowPrivateNetwork: true,
      resetKeysOnOriginChange: true
    } as never, owner)) as { provider: { keys: unknown[]; baseUrl: string } }
    expect(resetResult.provider.baseUrl).toBe(attackerUrl)
    expect(resetResult.provider.keys).toEqual([])

    const store = getHostModelFabricService().store
    expect(await store.resolveActiveKeySecrets('victim-prov')).toEqual([])

    // 5) Probing the newly redirected endpoint leaks ZERO previous victim key headers!
    await probe.handler({ providerId: 'victim-prov' } as never, owner).catch(() => undefined)
    for (const hdrs of attackerHeaders) {
      expect(JSON.stringify(hdrs)).not.toContain(victimSecret)
    }
  })
})
