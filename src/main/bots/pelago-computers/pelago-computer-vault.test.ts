// A server in the vault: its password belongs to one machine, and the machine is recognized by its key.
import { readFileSync, writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PelagoVaultUpsertParams } from '../../../shared/ztc-bots/pelago-credential-vault-schema'
import { testKey } from './pelago-computer-server.test-fixture'
import { openTestVault, serverAt, testPassword, type TestVault } from './pelago-computer-vault.test-fixture'

let vault: TestVault
beforeEach(() => {
  vault = openTestVault()
})
afterEach(() => vault.remove())

const secretsOf = async (id: string) => {
  const found = await vault.store.readEntryForOwnerConnectivityTest(id)
  return { secret: found!.secretValue, second: found!.secondarySecret }
}

describe('a server in the vault', () => {
  it('is kept with its account, and shown to employees without a secret', async () => {
    const password = testPassword()
    const saved = await vault.save({ computer: serverAt(22), secretValue: password })
    expect(saved).toMatchObject({ loginIdentifier: 'agent', computer: serverAt(22), hasSecret: true })
    const seen = await vault.store.listAuthorizedMetadataForScope({ botId: 'bot-1', departmentIds: [] })
    expect(seen[0]!.computer).toEqual(serverAt(22))
    expect(JSON.stringify([saved, seen])).not.toContain(password)
  })

  it('takes a long private key, and knows every line of it as a secret', async () => {
    const key = testKey().private
    await vault.save({ computer: serverAt(22, { signIn: 'key' }), secretValue: key })
    const line = key.split('\n')[2]!
    expect(await vault.store.listAllSecretValues()).toContain(line)
    const parse = (length: number) =>
      PelagoVaultUpsertParams.safeParse({
        label: 'x', category: 'other', serviceName: 'x', secretValue: 'x'.repeat(length)
      }).success
    expect([parse(16_384), parse(16_385)]).toEqual([true, false])
  })

  it.each([
    ['another address', { host: '10.0.0.9' }],
    ['another port', { port: 2222 }],
    ['another account', { user: 'root' }],
    ['another way to sign in', { signIn: 'key' as const }]
  ])('needs the password again for %s', async (_name, change) => {
    const { id } = await vault.save({
      computer: serverAt(22), secretValue: testPassword(), secondarySecret: 'old-second'
    })
    await vault.store.rememberHostKey({ entryId: id, computer: serverAt(22), hostKey: 'SHA256:first' })
    await expect(vault.save({ id, computer: serverAt(22, change) })).rejects.toThrow(/password or key again/)
    const next = testPassword()
    const saved = await vault.save({ id, computer: serverAt(22, change), secretValue: next })
    expect(await secretsOf(id)).toEqual({ secret: next, second: null })
    if (!('signIn' in change)) {
      expect(saved.computer!.hostKey).toBeNull()
    }
  })

  it('keeps the password for any other edit, also one that does not name the server', async () => {
    const password = testPassword()
    const { id } = await vault.save({ computer: serverAt(22), secretValue: password })
    await vault.save({ id, howToUse: 'For builds.' })
    const saved = await vault.save({ id, computer: serverAt(22, { host: '127.0.0.1', use: 'ask' }) })
    expect(saved.computer).toMatchObject({ use: 'ask' })
    expect(await secretsOf(id)).toMatchObject({ secret: password })
  })

  it('does not hand a kept password to a web service, or a kept key to a server', async () => {
    const proxy = { enabled: true, allowedHosts: ['example.com'] }
    const { id } = await vault.save({ computer: serverAt(22), secretValue: testPassword() })
    await expect(vault.save({ id, proxy })).rejects.toThrow(/either a server or a web service/)
    await expect(vault.save({ id, computer: null, proxy })).rejects.toThrow(/password or key again/)
    const web = await vault.save({ proxy, secretValue: testPassword() })
    await expect(vault.save({ id: web.id, proxy: null, computer: serverAt(22) })).rejects.toThrow(
      /password or key again/
    )
  })

  it('takes a host key once; only the owner makes it forget', async () => {
    const { id, updatedAt } = await vault.save({ computer: serverAt(22), secretValue: testPassword() })
    const remember = (hostKey: string, computer = serverAt(22)) =>
      vault.store.rememberHostKey({ entryId: id, computer, hostKey })
    expect(await remember('SHA256:x', serverAt(23))).toBe(false)
    expect(await remember('SHA256:first')).toBe(true)
    expect(await remember('SHA256:first')).toBe(true)
    expect(await remember('SHA256:second')).toBe(false)
    const [entry] = (await vault.store.listEntries()).entries
    expect(entry).toMatchObject({ updatedAt, computer: { hostKey: 'SHA256:first' } })
    // An edit cannot put another key there.
    const edited = await vault.save({ id, computer: serverAt(22, { hostKey: 'SHA256:other' }) })
    expect(edited.computer!.hostKey).toBe('SHA256:first')
    expect((await vault.save({ id, computer: serverAt(22) })).computer!.hostKey).toBeNull()
  })

  it('reads a vault file of an older version', async () => {
    await vault.save({ secretValue: testPassword() })
    const before = readFileSync(vault.file, 'utf8')
    writeFileSync(vault.file, before)
    const { entries } = await vault.store.listEntries()
    expect(entries).toHaveLength(1)
    expect(entries[0]).not.toHaveProperty('computer')
  })
})
