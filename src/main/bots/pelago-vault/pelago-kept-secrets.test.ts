// A password taken out of a pasted text: it waits under a code, everybody's texts are cleaned of it, nobody reads it.
import { readFileSync, writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeKey, openCompanyToolBench, type CompanyToolBench } from '../pelago-company-tools/pelago-company-tool.test-fixture'
import { KEPT_SECRET_TTL_MS, MAX_KEPT_SECRETS } from './pelago-kept-secrets'

let bench: CompanyToolBench
beforeEach(() => {
  bench = openCompanyToolBench()
})
afterEach(() => {
  vi.useRealTimers()
  bench.close()
})

const entry = (over = {}) => ({
  label: 'Exa', category: 'dev_service' as const, serviceName: 'Exa', visibility: 'all_bots' as const,
  proxy: { enabled: true, allowedHosts: ['api.exa.ai'] }, ...over
})

describe('a kept password', () => {
  it('waits under a code with a digit second, encrypted, and counts among all secret values', async () => {
    const [key, password] = [fakeKey(), fakeKey()]
    const refs = await bench.store.keepSecrets({
      secrets: [{ kind: 'key', value: key }, { kind: 'password', value: password }],
      hosts: ['API.exa.ai', 'api.exa.ai']
    })
    expect(refs).toHaveLength(2)
    expect(refs.every((ref) => /^k\d[0-9a-z]{6}$/.test(ref))).toBe(true)
    expect(readFileSync(bench.file, 'utf8')).not.toContain(key)
    expect(await bench.store.listAllSecretValues()).toEqual(expect.arrayContaining([key, password]))
    expect(await bench.store.keptSecretMeta(refs[0]!)).toEqual({ ref: refs[0], kind: 'key', hosts: ['api.exa.ai'] })
  })

  it('is in no list anybody reads', async () => {
    const key = fakeKey()
    const ref = await bench.keep(key)
    const seen = JSON.stringify([
      await bench.store.listEntries(),
      await bench.store.listAudit(),
      await bench.store.listAuthorizedMetadataForScope({ botId: 'bot-1', departmentIds: [] })
    ])
    expect(seen).not.toContain(key)
    expect(seen).not.toContain(ref)
  })

  it('knows the lines of a private key by themselves', async () => {
    const line = 'b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ'
    const head = ['-----BEGIN OPENSSH', 'PRIVATE KEY-----'].join(' ')
    await bench.keep(`${head}\n${line}\n-----END-----`, [], 'private_key')
    expect(await bench.store.listAllSecretValues()).toContain(line)
  })

  it('is gone when a tool took it over, when dropped, and after seven days', async () => {
    const taken = await bench.keep(fakeKey())
    await bench.store.upsertEntry(entry(), { secretRef: taken })
    await expect(bench.store.upsertEntry(entry({ label: 'Two' }), { secretRef: taken })).rejects.toThrow(/Paste the password again/)

    const dropped = await bench.keep(fakeKey())
    expect(await bench.store.dropKeptSecrets([dropped])).toBe(1)
    await expect(bench.store.keptSecretMeta(dropped)).rejects.toThrow(dropped)

    const old = fakeKey()
    const ref = await bench.keep(old)
    vi.useFakeTimers({ now: Date.now() + KEPT_SECRET_TTL_MS + 1, toFake: ['Date'] })
    await expect(bench.store.keptSecretMeta(ref)).rejects.toThrow(/older than 7 days/)
    expect(await bench.store.listAllSecretValues()).not.toContain(old)
  })

  it('stays when the entry it was for could not be saved', async () => {
    const ref = await bench.keep(fakeKey())
    await expect(bench.store.upsertEntry(entry({ proxy: { enabled: true, allowedHosts: [] } }), { secretRef: ref })).rejects.toThrow()
    await expect(bench.store.keptSecretMeta(ref)).resolves.toMatchObject({ ref })
  })

  it('makes room for the newest beyond the limit', async () => {
    const first = await bench.keep(fakeKey())
    let last = ''
    for (let count = 0; count < MAX_KEPT_SECRETS; count += 1) {
      last = await bench.keep(fakeKey())
    }
    await expect(bench.store.keptSecretMeta(first)).rejects.toThrow()
    await expect(bench.store.keptSecretMeta(last)).resolves.toBeDefined()
  })

  it('reads a vault file from before there were any', async () => {
    await bench.store.upsertEntry(entry({ secretValue: fakeKey() }))
    const [head, body] = readFileSync(bench.file, 'utf8').split('\n')
    const open = (text: string) => Buffer.from(Buffer.from(text, 'base64').toString('utf8'), 'hex').toString('utf8')
    const { kept: _kept, ...older } = JSON.parse(open(body!).slice(2)) as Record<string, unknown>
    const sealed = Buffer.from(Buffer.from(`S:${JSON.stringify(older)}`).toString('hex')).toString('base64')
    writeFileSync(bench.file, `${head}\n${sealed}\n`)
    expect((await bench.store.listEntries()).entries).toHaveLength(1)
    await expect(bench.keep(fakeKey())).resolves.toMatch(/^k\d/)
    expect((await bench.store.listEntries()).entries).toHaveLength(1)
  })
})
