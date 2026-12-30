// From a kept password to a tool that works, for each kind; and that the password never moves to another host.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runVaultConnectivityTest } from '../../pelago-direct/pelago-direct-vault-connectivity'
import { saveCompanyTool, saveCompanyToolOnce, storeCompanyTool } from './pelago-company-tool-save'
import { tryCompanyTool } from './pelago-company-tool-try'
import {
  computerDraft,
  fakeKey,
  openCompanyToolBench,
  webDraft,
  type CompanyToolBench
} from './pelago-company-tool.test-fixture'

let bench: CompanyToolBench
beforeEach(() => {
  bench = openCompanyToolBench()
})
afterEach(() => bench.close())

const entryOf = async (id: string) => (await bench.store.listEntries()).entries.find((entry) => entry.id === id)!

describe('a web address with a key', () => {
  it('becomes the same entry as from the form', async () => {
    const key = fakeKey()
    const secretRef = await bench.keep(key, ['api.exa.ai'])
    const saved = await storeCompanyTool(webDraft({ secretRef, howToUse: 'POST {"query":"..."}' }), bench.context)
    expect(saved).toMatchObject({ kind: 'web_service', name: 'Exa search' })
    expect(await entryOf(saved.id)).toMatchObject({
      visibility: 'all_bots',
      howToUse: 'POST {"query":"..."}',
      url: 'https://api.exa.ai',
      proxy: {
        enabled: true, allowedHosts: ['api.exa.ai'], authScheme: 'header', headerName: 'x-api-key', allowWriteMethods: false,
        mainCall: { method: 'POST', address: 'https://api.exa.ai/search' }
      },
      standingCalls: [{ method: 'POST', address: 'https://api.exa.ai/search' }]
    })
    expect(await bench.secretOf(saved.id)).toBe(key)
    await expect(bench.store.keptSecretMeta(secretRef)).rejects.toThrow()
    for (const [botId, ok] of [['bot-1', true], ['hired-later', true], [null, false]] as const) {
      const found = await bench.store.resolveAuthorizedSecretForProxy({
        entryRef: saved.id, scope: { botId, departmentIds: [] }, requireProxyEnabled: true
      })
      expect([botId, found.ok]).toEqual([botId, ok])
    }
  })

  it('goes only to the departments or employees chosen', async () => {
    const one = await storeCompanyTool(webDraft({ secretRef: await bench.keep(fakeKey()), forWhom: { who: 'departments', departmentIds: ['dept-a'] } }), bench.context)
    const other = await storeCompanyTool(webDraft({ secretRef: await bench.keep(fakeKey()), forWhom: { who: 'employees', employeeIds: ['bot-2'] } }), bench.context)
    const seen = async (botId: string, dept: string) =>
      (await bench.store.listAuthorizedMetadataForScope({ botId, departmentIds: [dept] })).map(({ id }) => id)
    expect(await seen('bot-1', 'dept-a')).toEqual([one.id])
    expect(await seen('bot-2', 'dept-b')).toEqual([other.id])
  })

  it('is tried without sending what could cost money, and a refused key is said so', async () => {
    const secretRef = await bench.keep(fakeKey())
    const sent: { method: string; address: string }[] = []
    let status = 405
    const callService: typeof runVaultConnectivityTest = async (params) => {
      sent.push({ method: params.method ?? '', address: params.testUrl ?? '' })
      return { ok: status < 300, status, latencyMs: 1 }
    }
    const saved = await storeCompanyTool(webDraft({ secretRef }), bench.context)
    expect(await tryCompanyTool(saved, bench.context, { callService })).toMatchObject({
      ok: true,
      words: expect.stringContaining('https://api.exa.ai/search itself was not called')
    })
    expect(sent).toEqual([{ method: 'GET', address: 'https://api.exa.ai/search' }])
    status = 401
    expect(await tryCompanyTool(saved, bench.context, { callService })).toMatchObject({ ok: false, words: expect.stringContaining('refused the key (401)') })
    status = 503
    expect((await tryCompanyTool(saved, bench.context, { callService })).ok).toBe(false)

    const get = await storeCompanyTool(webDraft({ secretRef: await bench.keep(fakeKey()), method: 'GET', address: 'https://api.exa.ai/me' }), bench.context)
    status = 200
    expect(await tryCompanyTool(get, bench.context, { callService })).toMatchObject({ ok: true, words: expect.stringContaining('It works') })
    status = 404
    expect((await tryCompanyTool(get, bench.context, { callService })).ok).toBe(false)
  })

  it('stays when the try fails, and the reason holds no key', async () => {
    const key = fakeKey()
    const secretRef = await bench.keep(key)
    const saved = await storeCompanyTool(webDraft({ secretRef }), bench.context)
    const tried = await tryCompanyTool(saved, bench.context, {
      callService: (params, options) =>
        runVaultConnectivityTest(params, {
          ...options,
          baseSecrets: [],
          transportOptions: {
            resolveDns: async () => [{ address: '93.184.216.34', family: 4 }],
            customTransport: async () => {
              throw new Error(`connection reset while sending ${key}`)
            }
          } as never
        })
    })
    expect(tried.ok).toBe(false)
    expect(tried.words).not.toContain(key)
    expect(await entryOf(saved.id)).toBeDefined()
  })

  it.each<[string, Record<string, unknown>, RegExp]>([
    ['no code', {}, /"secretRef": is missing/],
    ['a code nobody knows', { secretRef: 'k0000000' }, /"secretRef": Nothing is kept under the code k0000000/],
    ['an open connection', { address: 'http://api.exa.ai/search', secretRef: 'KEEP' }, /"address": must start with https/],
    ['the code in the address', { address: 'https://api.exa.ai/s?key=k1234567', secretRef: 'KEEP' }, /"address": must not hold the code/],
    ['an id of nothing', { id: 'v_gone', secretRef: 'KEEP' }, /"id": there is no saved web_service "v_gone"/]
  ])('is refused with %s', async (_name, over, words) => {
    const draft = over.secretRef === 'KEEP' ? { ...over, secretRef: await bench.keep(fakeKey()) } : over
    await expect(storeCompanyTool(webDraft(draft), bench.context)).rejects.toThrow(words)
    expect((await bench.store.listEntries()).entries).toEqual([])
  })
})

describe('changing a web service by its id', () => {
  const saved = async () => {
    const key = fakeKey()
    const { id } = await storeCompanyTool(webDraft({ secretRef: await bench.keep(key), howToUse: 'Old words.' }), bench.context)
    return { id, key }
  }

  it('keeps what the draft leaves out, the key too', async () => {
    const { id, key } = await saved()
    await storeCompanyTool(webDraft({ id, name: 'Exa', address: 'https://api.exa.ai/answer', withoutAsking: false }), bench.context)
    expect(await entryOf(id)).toMatchObject({ label: 'Exa', howToUse: 'Old words.', proxy: { mainCall: { address: 'https://api.exa.ai/answer' } } })
    expect(await bench.secretOf(id)).toBe(key)
  })

  it('never takes the key to another host without a new code', async () => {
    const { id, key } = await saved()
    const moved = webDraft({ id, address: 'https://evil.example.com/search' })
    await expect(storeCompanyTool(moved, bench.context)).rejects.toThrow(/"secretRef": is missing: the saved password or key belongs to another address/)
    expect(await bench.secretOf(id)).toBe(key)

    const next = fakeKey()
    await storeCompanyTool({ ...moved, secretRef: await bench.keep(next) } as never, bench.context)
    expect(await bench.secretOf(id)).toBe(next)
    expect((await entryOf(id)).proxy?.allowedHosts).toEqual(['evil.example.com'])
  })
})

describe('a server over SSH', () => {
  it('is kept with its password and tried by signing in', async () => {
    const password = fakeKey()
    const secretRef = await bench.keep(password, ['203.0.113.7'], 'password')
    const saved = await storeCompanyTool(computerDraft({ secretRef }), bench.context)
    expect(await entryOf(saved.id)).toMatchObject({
      visibility: 'all_bots',
      computer: { host: '203.0.113.7', port: 22_022, user: 'root', signIn: 'password', use: 'free', hostKey: null }
    })
    expect(await bench.secretOf(saved.id)).toBe(password)
    const tryComputer = vi.fn(async () => ({ ok: true, words: 'Ubuntu 24.04, 4 cores' }))
    expect(await tryCompanyTool(saved, bench.context, { tryComputer })).toEqual({ ok: true, words: 'Ubuntu 24.04, 4 cores' })
    expect(tryComputer).toHaveBeenCalledWith(saved.id, bench.store)
  })

  it('says when the code stands for something else than the way to sign in', async () => {
    const key = await bench.keep(fakeKey(), [], 'private_key')
    await expect(storeCompanyTool(computerDraft({ secretRef: key }), bench.context)).rejects.toThrow(/"signIn": the code k\w+ stands for a private key/)
    const password = await bench.keep(fakeKey(), [], 'password')
    await expect(storeCompanyTool(computerDraft({ secretRef: password, signIn: 'key' }), bench.context)).rejects.toThrow(/"signIn": .* so this must be "password"/)
  })

  it('needs a new code for another machine, and none for other changes', async () => {
    const password = fakeKey()
    const { id } = await storeCompanyTool(computerDraft({ secretRef: await bench.keep(password, [], 'password') }), bench.context)
    await bench.store.rememberHostKey({ entryId: id, computer: { host: '203.0.113.7', port: 22_022, user: 'root' }, hostKey: 'SHA256:first' })
    await expect(storeCompanyTool(computerDraft({ id, host: '203.0.113.8' }), bench.context)).rejects.toThrow(/"secretRef": is missing/)
    await storeCompanyTool(computerDraft({ id, use: 'ask' }), bench.context)
    expect((await entryOf(id)).computer).toMatchObject({ use: 'ask', hostKey: 'SHA256:first' })
    expect(await bench.secretOf(id)).toBe(password)
  })

  it('goes on recognizing the server after any change but another address or account', async () => {
    const secretRef = await bench.keep(fakeKey(), [], 'password')
    const { id } = await storeCompanyTool(computerDraft({ secretRef }), bench.context)
    const machine = { host: '203.0.113.7', port: 22_022, user: 'root' }
    await bench.store.rememberHostKey({ entryId: id, computer: machine, hostKey: 'SHA256:first' })
    const hostKeyAfter = async (over: Record<string, unknown>) => {
      await storeCompanyTool(computerDraft({ id, ...over }), bench.context)
      return (await entryOf(id)).computer?.hostKey
    }
    for (const over of [
      { name: 'Compute' },
      { howToUse: 'For long jobs.' },
      { forWhom: { who: 'employees', employeeIds: ['bot-1'] } },
      { use: 'ask' },
      { secretRef: await bench.keep(fakeKey(), [], 'password') }
    ]) {
      expect([over, await hostKeyAfter(over)]).toEqual([over, 'SHA256:first'])
    }
    for (const other of [{ port: 22 }, { user: 'agent' }, { host: '203.0.113.8' }]) {
      const code = await bench.keep(fakeKey(), [], 'password')
      expect([other, await hostKeyAfter({ ...other, secretRef: code })]).toEqual([other, null])
      await hostKeyAfter({ secretRef: await bench.keep(fakeKey(), [], 'password') })
      await bench.store.rememberHostKey({ entryId: id, computer: machine, hostKey: 'SHA256:first' })
    }
  })

  it('is not added twice by the owner unless they insist', async () => {
    const server = async () => computerDraft({ secretRef: await bench.keep(fakeKey(), [], 'password'), host: '127.0.0.1', port: 1 })
    const first = await saveCompanyToolOnce(await server(), bench.context)
    await expect(saveCompanyToolOnce(await server(), bench.context)).rejects.toThrow(`"same": this tool exists already: "${first.name}"`)
    expect((await saveCompanyToolOnce(await server(), bench.context, true)).id).not.toBe(first.id)
    expect((await saveCompanyToolOnce({ ...(await server()), id: first.id }, bench.context)).id).toBe(first.id)
  })

  it('stays when nothing answers there', async () => {
    const secretRef = await bench.keep(fakeKey(), [], 'password')
    const saved = await saveCompanyTool(computerDraft({ secretRef, host: '127.0.0.1', port: 1 }), bench.context)
    expect(saved.tried.ok).toBe(false)
    expect(saved.tried.words.length).toBeGreaterThan(10)
    expect(await entryOf(saved.id)).toBeDefined()
  })
})
