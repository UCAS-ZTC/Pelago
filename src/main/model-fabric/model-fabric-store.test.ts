import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  _resetSecretStoreForTests,
  setSecretStore,
  type SecretStore
} from '../../shared/secure-storage/secret-store'
import {
  ModelFabricProviderSchema,
  cnyPer1MToUsd,
  isSafeModelFabricProviderId,
  maskApiKeyTail,
  validateRawApiKey
} from '../../shared/model-fabric/model-fabric-schemas'
import {
  getModelFabricPreset,
  resolvePresetProtocolDefaults
} from '../../shared/model-fabric/model-fabric-presets'
import {
  joinGeminiPassThroughUrl,
  joinProviderEndpoint,
  normalizeProviderBaseUrl,
  scrubUrlSecrets
} from '../../shared/model-fabric/model-fabric-url-normalization'
import { entryMatchesRef } from '../bots/pelago-model-routing/pelago-model-candidate-ranking'
import type { PelagoModelCatalogEntry } from '../../shared/ztc-bots/pelago-model-registry-schema'
import {
  LastGoodHandEditedError,
  backupPathOf,
  readLastGoodJson,
  writeLastGoodJson
} from './lastgood-json-file'
import {
  ModelFabricAddressBlockedError,
  assertUpstreamUrlAllowed
} from './model-fabric-address-guard'
import { ModelFabricVaultError, createModelFabricKeyVault } from './model-fabric-key-vault'
import { createModelFabricProviderStore } from './model-fabric-provider-store'

function xorBytes(input: Uint8Array): Buffer {
  return Buffer.from(input.map((byte) => byte ^ 0x5a))
}

function makeFakeSecretStore(available = true): SecretStore {
  const prefix = Buffer.from('SEAL:')
  return {
    isEncryptionAvailable: () => available,
    encryptString: (plain) => Buffer.concat([prefix, xorBytes(Buffer.from(plain, 'utf8'))]),
    decryptString: (cipher) => {
      if (!cipher.subarray(0, prefix.length).equals(prefix)) {
        throw new Error('bad cipher')
      }
      return xorBytes(cipher.subarray(prefix.length)).toString('utf8')
    },
    describeProtectionGap: () => (available ? null : 'mock unavailable')
  }
}

describe('model-fabric URL normalization, path join & secret scrubbing', () => {
  it('strips pasted suffixes, handles /v1beta/openai & /models/ prefix, and resolves protocol presets', () => {
    expect(
      normalizeProviderBaseUrl('https://api.openai.com/v1/chat/completions/', 'openai-chat')
    ).toEqual({ ok: true, normalized: 'https://api.openai.com/v1', strippedSuffix: true })
    expect(joinProviderEndpoint('https://open.bigmodel.cn/api/paas/v4', 'chat-completions')).toBe(
      'https://open.bigmodel.cn/api/paas/v4/chat/completions'
    )
    expect(
      joinProviderEndpoint(
        'https://generativelanguage.googleapis.com/v1beta/openai',
        'chat-completions'
      )
    ).toBe('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions')
    expect(
      normalizeProviderBaseUrl('https://gw.example.com/models/gemini/v1beta/models/g:gen', 'gemini')
    ).toEqual({
      ok: true,
      normalized: 'https://gw.example.com/models/gemini',
      strippedSuffix: true
    })
    expect(
      resolvePresetProtocolDefaults(getModelFabricPreset('deepseek'), 'anthropic-messages').baseUrl
    ).toBe('https://api.deepseek.com/anthropic')
    expect(resolvePresetProtocolDefaults(getModelFabricPreset('gemini'), 'openai-chat')).toEqual({
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      authHeaderMode: 'bearer'
    })
  })

  it('blocks traversal/origin escape in joinGeminiPassThroughUrl and rejects *.localhost / localhost.', () => {
    expect(normalizeProviderBaseUrl('http://evil.localhost:3425', 'openai-chat').ok).toBe(false)
    expect(normalizeProviderBaseUrl('http://localhost.:3425', 'openai-chat').ok).toBe(false)
    expect(() =>
      joinGeminiPassThroughUrl('https://gw.example.com/team-a/v1beta', '/../../team-b/admin')
    ).toThrow()
    expect(() => joinGeminiPassThroughUrl('https://gw.example.com', '//evil.com/x')).toThrow()
    expect(
      joinGeminiPassThroughUrl(
        'https://gw.example.com/team-a',
        '/v1beta/models/gemini-2.5-pro:generateContent?alt=sse'
      )
    ).toBe('https://gw.example.com/team-a/v1beta/models/gemini-2.5-pro:generateContent?alt=sse')
  })

  it('scrubs punctuated URLs, malformed URL fallback, and non-Bearer auth headers', () => {
    const raw =
      '[https://user:pw@host:8080)?key=tok123] x-api-key: raw_secret Authorization: Bearer id:secret99'
    const scrubbed = scrubUrlSecrets(raw)
    expect(scrubbed).not.toContain('pw')
    expect(scrubbed).not.toContain('tok123')
    expect(scrubbed).not.toContain('raw_secret')
    expect(scrubbed).not.toContain('secret99')
  })

  it('[C-01] preserves Chinese/English prose after Token/Basic/Bearer/ApiKey while still redacting real credentials', () => {
    const prose =
      '零 Token 简报快照功能 · Zero Token briefing snapshot · Basic authentication flow · Bearer header · ApiKey docs'
    expect(scrubUrlSecrets(prose)).toBe(prose)

    const synthSk = ['sk', 'abc1234567890xyz'].join('-')
    const synthGhp = ['ghp', 'abcdefghijkl123456'].join('_')
    const synthBasic = Buffer.from('user:pass').toString('base64')
    const synthJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjMifQ', 'sig12345'].join('.')

    expect(scrubUrlSecrets(`Bearer ${synthSk}`)).toBe('Bearer REDACTED')
    expect(scrubUrlSecrets(`Token ${synthGhp}`)).toBe('Token REDACTED')
    expect(scrubUrlSecrets(`Basic ${synthBasic}`)).toBe('Basic REDACTED')
    expect(scrubUrlSecrets(`ApiKey ${synthJwt}`)).toBe('ApiKey REDACTED')
    expect(scrubUrlSecrets('Authorization: Bearer id:secret99')).toBe(
      'Authorization: Bearer REDACTED'
    )
  })
})

describe('model-fabric SSRF address guard (FakeIP & cloud IMDS)', () => {
  it('allows Clash/sing-box/Loon FakeIP + known paired AAAA while excluding paired AAAA from dialable', async () => {
    const clash = await assertUpstreamUrlAllowed('https://api.anthropic.com', {
      resolve: async () => ['198.18.0.42', 'fdfe:dcba:9876::1', '2001:2::42', 'fc00::5']
    })
    expect(clash.usedFakeIp).toBe(true)
    expect(clash.dialableAddresses).toEqual(['198.18.0.42'])

    const loon = await assertUpstreamUrlAllowed('https://api.openai.com', {
      resolve: async () => ['198.18.1.9', 'fd27:712::198.18.1.9']
    })
    expect(loon.dialableAddresses).toEqual(['198.18.1.9'])
  })

  it('blocks AWS IPv6 IMDSv2 paired with FakeIP, Alibaba IMDS, direct FakeIP literals, and DNS rebinding', async () => {
    const blocked: [string, string[], boolean][] = [
      ['https://evil.example.com', ['198.18.0.1', 'fd00:ec2::254'], false],
      ['https://evil.example.com', ['198.18.0.1', 'fd12:3456::1'], false],
      ['https://evil.example.com', ['1.2.3.4', 'fd27:712::1.2.3.4'], false],
      ['http://198.18.0.1/v1', ['198.18.0.1'], false],
      ['https://nat64fake.example.com', ['64:ff9b::198.18.0.1'], false],
      ['http://imds.local', ['100.100.100.200'], true],
      ['http://imds6.local', ['fd00:ec2::254'], true],
      ['https://rebind.example.com', ['127.0.0.1'], false],
      ['https://nat64.example.com', ['64:ff9b::169.254.169.254'], false]
    ]
    for (const [url, answers, allowPrivateNetwork] of blocked) {
      await expect(
        assertUpstreamUrlAllowed(url, { allowPrivateNetwork, resolve: async () => answers })
      ).rejects.toBeInstanceOf(ModelFabricAddressBlockedError)
    }
  })
})

describe('lastgood crash recovery, oversized & torn-write handling', () => {
  let dir: string
  const validate = (v: unknown): { n: number } | null =>
    v && typeof v === 'object' && typeof (v as { n?: unknown }).n === 'number'
      ? { n: (v as { n: number }).n }
      : null

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pelago-lastgood-'))
  })
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('recovers from all-NUL, torn partial-NUL, and oversized primaries; protects hand-edits', async () => {
    const target = join(dir, 'state.json')
    await writeLastGoodJson(target, { n: 1 }, validate, { protectHandEdits: true })
    await writeLastGoodJson(target, { n: 2 }, validate, { protectHandEdits: true })

    // Partial-NUL torn write must NOT be treated as a human hand-edit.
    await writeFile(target, Buffer.concat([Buffer.from('{"n":'), Buffer.alloc(16, 0)]))
    expect(await readLastGoodJson(target, validate)).toMatchObject({
      status: 'recovered',
      value: { n: 1 }
    })
    await writeLastGoodJson(target, { n: 3 }, validate, { protectHandEdits: true })
    expect((await readdir(dir)).some((n) => n.startsWith('state.json.bad-'))).toBe(true)

    // Oversized binary file recovers intact `.bak` (`{ n: 1 }`, never clobbered by torn write) and renames aside.
    await writeFile(target, Buffer.alloc(1024, 0))
    expect(await readLastGoodJson(target, validate, 256)).toMatchObject({
      status: 'recovered',
      value: { n: 1 }
    })
    await writeLastGoodJson(target, { n: 4 }, validate, { protectHandEdits: true, maxBytes: 256 })

    // Hand-edited broken text JSON refuses overwrite.
    await writeFile(target, '{ "n": broken }', 'utf8')
    await expect(
      writeLastGoodJson(target, { n: 5 }, validate, { protectHandEdits: true })
    ).rejects.toBeInstanceOf(LastGoodHandEditedError)

    // Deliberate ENOENT never revives `.bak`.
    expect(backupPathOf(target)).toBe(`${target}.bak`)
    await rm(target)
    expect(await readLastGoodJson(target, validate)).toEqual({ status: 'missing' })
  })
})

describe('vault security, schemas & providerId ref isolation', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pelago-mf-store-'))
    setSecretStore(makeFakeSecretStore(true))
  })
  afterEach(async () => {
    _resetSecretStoreForTests()
    await rm(dir, { recursive: true, force: true })
  })

  it('rejects prototype keys, unnormalized URLs, newline secrets, overflow CNY, and misrouted native refs', () => {
    expect(isSafeModelFabricProviderId('constructor')).toBe(false)
    expect(isSafeModelFabricProviderId('prototype')).toBe(false)
    expect(validateRawApiKey('sk-valid-key\n')).not.toBeNull()
    expect(maskApiKeyTail('short')).toBe('••••')
    expect(cnyPer1MToUsd(1e305, 1e-10)).toBe(0)
    expect(Object.is(cnyPer1MToUsd(-0, 7.25), 0)).toBe(true)

    expect(
      ModelFabricProviderSchema.safeParse({
        id: 'p1',
        label: 'P1',
        presetId: 'custom',
        protocol: 'openai-chat',
        baseUrl: 'https://api.openai.com/v1/chat/completions/',
        authHeaderMode: 'bearer',
        enabled: true,
        keys: [],
        models: [],
        failover: { cooldownMs: 60_000, maxAttempts: 3 },
        createdAt: 1,
        updatedAt: 1
      }).success
    ).toBe(false)

    const nativeEntry = { agent: 'claude', modelId: 'claude-sonnet-4-5' } as PelagoModelCatalogEntry
    expect(
      entryMatchesRef(nativeEntry, {
        agent: 'claude',
        providerId: 'my-relay',
        model: 'claude-sonnet-4-5'
      })
    ).toBe(false)
    expect(
      entryMatchesRef(
        { ...nativeEntry, providerId: 'my-relay' },
        { agent: 'claude', model: 'claude-sonnet-4-5' }
      )
    ).toBe(false)
    expect(
      entryMatchesRef(
        { ...nativeEntry, providerId: 'my-relay' },
        { agent: 'claude', providerId: 'my-relay', model: 'claude-sonnet-4-5' }
      )
    ).toBe(true)
  })

  it('refuses sealed-to-plaintext backup downgrade, validates base64, and rolls back on failure', async () => {
    const vaultPath = join(dir, 'keys.enc')
    const vault = createModelFabricKeyVault(vaultPath)
    await vault.setKey('relay', 'k1', 'sk-secret-alpha-1111')
    // Inject a stale plaintext `.bak` and corrupt the encrypted primary ciphertext.
    const plainBak = `pelago-model-fabric-v1:plaintext:${Buffer.from(JSON.stringify({ version: 1, keys: { 'relay:k1': 'stale' } })).toString('base64')}`
    await writeFile(`${vaultPath}.bak`, plainBak, 'utf8')
    await writeFile(vaultPath, 'pelago-model-fabric-v1:encrypted:AAAA', 'utf8')
    await expect(vault.getKey('relay', 'k1')).rejects.toThrow()

    // Deleting via store seals cleanly, never leaks raw secret into JSON, and rejects stale learned auth.
    const store = createModelFabricProviderStore({ dataDir: dir })
    await store.upsertProvider({
      id: 'relay',
      label: 'Relay',
      presetId: 'custom',
      protocol: 'anthropic-messages',
      baseUrl: 'https://relay.example.com/v1/messages',
      authHeaderMode: 'auto'
    })
    const secret = 'sk-ant-secret-value-9876'
    const saved = await store.addProviderKey('relay', { label: 'Main', secret })
    expect(await readFile(store.filePath, 'utf8')).not.toContain(secret)
    await store.recordLearnedAuthHeader('relay', 'x-api-key', {
      baseUrl: 'https://other.example.com'
    })
    expect((await store.getProvider('relay'))?.learnedAuthHeader).toBeUndefined()

    // Invalid key label must fail BEFORE mutating vault.
    await expect(
      store.updateProviderKey('relay', saved.keys[0]!.keyId, {
        label: '   ',
        secret: 'sk-ant-new-000000'
      })
    ).rejects.toThrow()
    expect((await store.resolveActiveKeySecrets('relay'))[0]?.secret).toBe(secret)

    // Last-key delete removes both primary and `.bak`.
    await store.deleteProvider('relay')
    expect(await store.protectionStatus()).toBeNull()
    expect(await readdir(dir)).not.toContain('pelago-model-fabric-keys.enc.bak')
    expect(new ModelFabricVaultError('x').name).toBe('ModelFabricVaultError')
  })
})
