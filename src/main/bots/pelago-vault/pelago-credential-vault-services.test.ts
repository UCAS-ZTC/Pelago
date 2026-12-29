// A saved service for every employee: who gets it, what they are told, and files of other versions.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../../shared/secure-storage/secret-store'
import en from '../../../shared/i18n/pelago-en.json'
import zhHant from '../../../shared/i18n/pelago-zh-Hant.json'
import zh from '../../../shared/i18n/pelago-zh.json'
import {
  PelagoVaultUpsertParams,
  type PelagoVaultUpsertInput
} from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import { resolveDirectMcpVaultBindings } from '../../pelago-direct/pelago-direct-mcp-vault'
import { runVaultConnectivityTest } from '../../pelago-direct/pelago-direct-vault-connectivity'
import { execDirectVaultListCredentials } from '../../pelago-direct/pelago-direct-vault-executor'
import { isCallerAuthorizedForVaultEntry } from './pelago-credential-vault-proxy-resolver'
import {
  createPelagoCredentialVaultStore,
  type PelagoCredentialVaultStore
} from './pelago-credential-vault-store'

const HEADER = 'PELAGO-CRED-VAULT-ENC-V1\n'
const KEY = ['tvly', 'fake', 'a1b2c3d4e5'].join('-')
const SEARCH = 'https://api.exa.ai/search'

let dir = ''
let file = ''
let store: PelagoCredentialVaultStore

const writePlain = (payload: unknown): void =>
  writeFileSync(file, `${HEADER}${Buffer.from(`S:${JSON.stringify(payload)}`).toString('base64')}\n`)
const readPlain = () =>
  JSON.parse(
    Buffer.from(readFileSync(file, 'utf8').slice(HEADER.length), 'base64').toString('utf8').slice(2)
  )
const scope = (botId: string | null) => ({ botId, departmentIds: [] })

const save = (over: Partial<PelagoVaultUpsertInput> = {}) =>
  store.upsertEntry(
    PelagoVaultUpsertParams.parse({
      label: 'Exa',
      alias: 'exa',
      category: 'dev_service',
      serviceName: 'Exa',
      visibility: 'all_bots',
      proxy: {
        enabled: true,
        allowedHosts: ['api.exa.ai'],
        authScheme: 'header',
        headerName: 'x-api-key',
        mainCall: { method: 'POST', address: `${SEARCH}?q=dropped` }
      },
      secretValue: KEY,
      ...over
    })
  )

beforeEach(() => {
  setSecretStore({
    isEncryptionAvailable: () => true,
    mockKeychain: () => false,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' }),
    encryptString: (text) => Buffer.from(`S:${text}`, 'utf8'),
    decryptString: (cipher) => cipher.toString('utf8').slice(2)
  })
  dir = mkdtempSync(join(tmpdir(), 'pelago-services-'))
  file = join(dir, 'vault.enc')
  store = createPelagoCredentialVaultStore(file)
})
afterEach(() => {
  _resetSecretStoreForTests()
  rmSync(dir, { recursive: true, force: true })
})

describe('all employees', () => {
  it('may list it, call it and use it in a tool server, also when they were hired later', async () => {
    const entry = await save()
    const resolve = (caller: ReturnType<typeof scope> & { isLocalDesktopOwner?: boolean }) =>
      store.resolveAuthorizedSecretForProxy({ entryRef: 'exa', scope: caller, requireProxyEnabled: true })
    for (const bot of ['bot-1', 'hired-later']) {
      expect(await store.listAuthorizedMetadataForScope(scope(bot))).toHaveLength(1)
      expect(await store.listAuthorizedMetadataForBot(bot, null)).toHaveLength(1)
      expect(await resolve(scope(bot))).toMatchObject({ ok: true, secretValue: KEY })
    }
    // A turn that does not act for the owner, or a paused employee, comes without an employee.
    expect(await resolve(scope(null))).toMatchObject({ ok: false })
    expect(await store.listAuthorizedMetadataForScope(scope(null))).toEqual([])

    const bound = await resolveDirectMcpVaultBindings({
      server: { name: 'exa', command: 'node', args: [], env: { EXA_API_KEY: '${vault:exa}' } },
      scope: 'host',
      hostFolder: dir,
      callerScope: scope('hired-later'),
      vaultStore: store
    })
    expect(JSON.stringify(bound.stdioEnv)).toContain(KEY)
    expect(entry).toMatchObject({ authorizedBotIds: [], authorizedDepartmentIds: [] })
  })

  it('stays when a department or an employee is removed, while the other kinds still shrink', async () => {
    await save()
    await save({ alias: 'one', visibility: 'bots', authorizedBotIds: ['bot-1'] })
    await save({ alias: 'dept', visibility: 'departments', authorizedDepartmentIds: ['dept-1'] })
    expect(await store.pruneDeletedBotAcl('bot-1')).toBe(1)
    expect(await store.pruneDeletedDepartmentAcl('dept-1')).toBe(1)
    const { entries } = await store.listEntries()
    expect(Object.fromEntries(entries.map(({ alias, visibility }) => [alias, visibility]))).toEqual({
      exa: 'all_bots',
      one: 'owner_only',
      dept: 'owner_only'
    })
  })

  it('is closed for a version that does not know the word: every unknown visibility is refused', async () => {
    await save()
    expect(readPlain()).toMatchObject({
      version: 1,
      entries: [{ visibility: 'all_bots', authorizedBotIds: [], authorizedDepartmentIds: [] }]
    })
    const unknown = { visibility: 'word-of-a-later-version', authorizedBotIds: ['b'], authorizedDepartmentIds: ['d'] }
    expect(isCallerAuthorizedForVaultEntry(unknown as never, { botId: 'b', departmentIds: ['d'] })).toBe(false)
  })
})

describe('a file from before', () => {
  const old = {
    id: 'v_old',
    alias: 'crm',
    label: 'CRM',
    category: 'dev_service',
    serviceName: 'CRM',
    loginIdentifier: 'crm-bot',
    url: 'https://crm.example.com',
    notesNonSecret: 'ask Li for the contract',
    tags: ['sales'],
    visibility: 'bots',
    authorizedDepartmentIds: [],
    authorizedBotIds: ['bot-1'],
    proxy: {
      enabled: true,
      allowedHosts: ['crm.example.com'],
      authScheme: 'bearer',
      headerName: null,
      secretSlot: 'secretValue',
      allowWriteMethods: true,
      allowPrivateNetwork: false
    },
    secretValue: KEY,
    secondarySecret: null,
    recoveryNotes: null,
    hasSecret: true,
    hasSecondarySecret: false,
    hasRecoveryNotes: false,
    createdAt: 1,
    updatedAt: 2
  }

  it('works as it did, never shows the private note, and keeps everything when it is edited', async () => {
    writePlain({ version: 1, entries: [old], audits: [] })
    const [entry] = (await store.listEntries()).entries
    expect(entry).toMatchObject({ visibility: 'bots', authorizedBotIds: ['bot-1'], proxy: old.proxy })
    expect(entry!.standingCalls).toBeUndefined()

    const listed = await execDirectVaultListCredentials(
      { resolveCallerVaultScope: async () => scope('bot-1') } as never,
      [],
      store
    )
    expect(listed.text).toContain('crm.example.com')
    expect(listed.text).not.toContain('contract')

    await store.upsertEntry(
      PelagoVaultUpsertParams.parse({
        id: old.id, label: 'CRM 2', category: 'dev_service', serviceName: 'CRM', howToUse: 'GET /customers'
      })
    )
    const [saved] = readPlain().entries
    expect(saved).toMatchObject({
      ...old, label: 'CRM 2', howToUse: 'GET /customers', updatedAt: expect.any(Number)
    })
  })
})

describe('what employees are told', () => {
  it('goes out with the list, together with the address to call', async () => {
    await save({ howToUse: 'POST {"query":"words"}\nresults[].url', standingCalls: [{ method: 'POST', address: SEARCH }] })
    const listed = await execDirectVaultListCredentials(
      { resolveCallerVaultScope: async () => scope('bot-7') } as never,
      [],
      store
    )
    expect(listed.untrustedSourceLabel).toContain('your owner wrote')
    expect(JSON.parse(listed.text).credentials).toEqual([
      expect.objectContaining({
        howToUse: 'POST {"query":"words"}\nresults[].url',
        callMethod: 'POST',
        callAddress: SEARCH,
        runsWithoutAsking: [`POST ${SEARCH}`]
      })
    ])
    expect(listed.text).not.toContain(KEY)
  })

  it('may not hold this key, another saved key, or something that looks like one', async () => {
    const other = ['other', 'service', 'pass', '445566'].join('-')
    await save({ alias: 'two', secretValue: other })
    for (const howToUse of [
      `use ${KEY}`,
      `use ${KEY.toUpperCase()}`,
      `${KEY.slice(0, 9)}\n${KEY.slice(9)}`,
      `same as ${other}`,
      `Authorization: Bearer ${['sk', 'proj', 'abcdefghijklmnopqrstuvwx1234567890'].join('-')}`
    ]) {
      await expect(save({ howToUse }), howToUse.slice(0, 6)).rejects.toThrow(/text for employees contains a key/)
    }
    const entry = await save({ howToUse: 'the password is open-sesame-99' })
    await expect(
      store.upsertEntry({ ...entry, alias: 'exa', secretValue: 'open-sesame-99' } as never)
    ).rejects.toThrow(/text for employees contains a key/)
  })

  it('may be what the presets say, in every language', async () => {
    for (const howToUse of [en, zh, zhHant].flatMap((words) => Object.values(words.pelago.vault.howTo))) {
      expect((await save({ alias: null, howToUse })).howToUse).toBe(howToUse)
    }
  })

  it('is at most 1000 characters of plain text', () => {
    const parse = (howToUse: string) =>
      PelagoVaultUpsertParams.safeParse({ label: 'x', category: 'other', serviceName: 'x', howToUse }).success
    expect(parse('a\nb\tc')).toBe(true)
    expect(parse('x'.repeat(1001))).toBe(false)
    expect(parse('a\u0007b')).toBe(false)
  })
})

describe('addresses allowed for good', () => {
  it('are kept as https addresses of this key without a query, and fall out with the website', async () => {
    const entry = await save({
      standingCalls: [
        { method: 'POST', address: `${SEARCH}?a=1` },
        { method: 'POST', address: SEARCH },
        { method: 'POST', address: 'http://api.exa.ai/search' },
        { method: 'POST', address: 'https://evil.example/search' }
      ]
    })
    expect(entry.standingCalls).toEqual([{ method: 'POST', address: SEARCH }])
    const moved = await store.upsertEntry({
      id: entry.id, label: 'Exa', category: 'dev_service', serviceName: 'Exa',
      proxy: { enabled: true, allowedHosts: ['example.com'] }
    })
    expect(moved.standingCalls).toBeUndefined()
    expect(moved.proxy?.mainCall).toBeUndefined()
    const off = await store.upsertEntry({
      id: entry.id, label: 'Exa', category: 'dev_service', serviceName: 'Exa', proxy: null
    })
    expect(off.standingCalls).toBeUndefined()
  })

  it('know no DELETE and no GET, and the service address must be reachable', async () => {
    const parse = (method: string) =>
      PelagoVaultUpsertParams.safeParse({
        label: 'x', category: 'other', serviceName: 'x', standingCalls: [{ method, address: SEARCH }]
      }).success
    expect(['POST', 'PUT', 'PATCH', 'DELETE', 'GET'].map(parse)).toEqual([true, true, true, false, false])
    await expect(
      save({
        proxy: {
          enabled: true,
          allowedHosts: ['api.exa.ai'],
          mainCall: { method: 'POST', address: 'https://evil.example/' }
        }
      })
    ).rejects.toThrow(/service address/)
  })
})

it('needs an account only where the account is sent', async () => {
  expect((await save()).loginIdentifier).toBe('')
  await expect(
    save({ alias: 'b', proxy: { enabled: true, allowedHosts: ['api.exa.ai'], authScheme: 'basic' } })
  ).rejects.toThrow(/Account/)
})

it('is tried with one real request at its own address, and at no other', async () => {
  const entry = await save()
  const sent: { url: string; key?: string }[] = []
  const attempt = (testUrl: string) =>
    runVaultConnectivityTest(
      { entryId: entry.id, testUrl, method: 'POST', body: '{"query":"tea"}', proxy: entry.proxy! },
      {
        vaultStore: store,
        baseSecrets: [],
        transportOptions: {
          resolveDns: async () => ['93.184.216.34'],
          customTransport: async (url, init) => {
            sent.push({ url: url.toString(), key: init.headers['x-api-key'] })
            return new Response(`{"results":[],"echo":"${KEY}"}`)
          }
        }
      }
    )
  const answer = await attempt(SEARCH)
  expect(answer).toMatchObject({ ok: true, status: 200 })
  expect(answer.snippet).toContain('results')
  expect(answer.snippet).not.toContain(KEY)
  expect(sent).toEqual([{ url: SEARCH, key: KEY }])
  expect(await attempt('https://api.exa.ai/contents')).toMatchObject({ ok: false, status: null })
  expect(sent).toHaveLength(1)
})
