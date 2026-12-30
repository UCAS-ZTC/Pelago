// Signing in to a real SSH server on this computer.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PELAGO_COMPUTER_PROBLEMS } from '../../../shared/ztc-bots/pelago-computer-words'
import { closeAllComputers } from './pelago-computer-connections'
import {
  inShell,
  startTestServer,
  testKey,
  type TestServer
} from './pelago-computer-server.test-fixture'
import { signInToComputer } from './pelago-computer-sign-in'
import { machineWords, tryComputer } from './pelago-computer-try'
import { openTestVault, serverAt, testPassword, type TestVault } from './pelago-computer-vault.test-fixture'

let vault: TestVault
const servers: TestServer[] = []
const start = async (options: Parameters<typeof startTestServer>[0]): Promise<TestServer> => {
  const server = await startTestServer(options)
  servers.push(server)
  return server
}
const hostKeyKept = async () => (await vault.store.listEntries()).entries[0]!.computer!.hostKey

beforeEach(() => {
  vault = openTestVault()
})
afterEach(async () => {
  closeAllComputers()
  await Promise.all(servers.splice(0).map((server) => server.close()))
  vault.remove()
})

describe('the first try of a server', () => {
  it.each(['password', 'asksForPassword'] as const)('signs in with %s and keeps the host key', async (way) => {
    const password = testPassword()
    const server = await start({
      [way]: password,
      answer: (_command, channel) => {
        channel.write('name=Ubuntu 24.04 LTS\ncores=4\nmemory=8143212\ndisk=54525952\n')
        channel.exit(0)
        channel.end()
      }
    })
    const { id } = await vault.save({ computer: serverAt(server.port), secretValue: password })
    expect(await tryComputer(id, vault.store)).toEqual({
      ok: true,
      words: 'Ubuntu 24.04 LTS \u00b7 4 CPU \u00b7 7.8 GB RAM \u00b7 52 GB free'
    })
    expect(await hostKeyKept()).toBe(server.hostKey)
  })

  it('signs in with a private key, also one with a passphrase or with Windows line ends', async () => {
    const passphrase = testPassword()
    for (const [key, second, change] of [
      [testKey(), null, (text: string) => text.replaceAll('\n', '\r\n')],
      [testKey(passphrase), passphrase, (text: string) => text.trim()]
    ] as const) {
      const server = await start({ publicKey: key.public })
      const { id } = await vault.save({
        computer: serverAt(server.port, { signIn: 'key' }),
        secretValue: change(key.private),
        secondarySecret: second
      })
      expect(await tryComputer(id, vault.store)).toMatchObject({ ok: true })
    }
  })

  it('says why a private key cannot be used, without calling the server', async () => {
    const server = await start({ publicKey: testKey().public })
    const locked = testKey(testPassword()).private
    for (const [secretValue, secondarySecret] of [
      ['not a key', null], [locked, null], [locked, 'wrong']
    ] as const) {
      const { id } = await vault.save({
        computer: serverAt(server.port, { signIn: 'key' }), secretValue, secondarySecret
      })
      expect(await tryComputer(id, vault.store)).toEqual({
        ok: false, words: PELAGO_COMPUTER_PROBLEMS.key_unreadable, problem: 'secret_refused'
      })
    }
    expect(server.connected()).toBe(0)
  })

  it('tells a wrong password, a one-time code and a server that is off apart', async () => {
    const right = testPassword()
    const plain = await start({ password: right })
    const pam = await start({ asksForPassword: right })
    const code = await start({ asksForPassword: right, question: 'One-time password: ' })
    const words = async (port: number, secretValue: string) => {
      const { id } = await vault.save({ computer: serverAt(port), secretValue })
      const tried = await tryComputer(id, vault.store)
      return [tried.words, tried.problem]
    }
    const { refused, one_time_code: oneTime, unreachable } = PELAGO_COMPUTER_PROBLEMS
    expect(await words(plain.port, testPassword())).toEqual([refused, 'secret_refused'])
    expect(await words(pam.port, testPassword())).toEqual([refused, 'secret_refused'])
    expect(await words(code.port, right)).toEqual([oneTime, 'other'])
    const { port } = plain
    await plain.close()
    expect(await words(port, right)).toEqual([unreachable, 'unreachable'])
    expect(await hostKeyKept()).toBeNull()
  })

  it('sends nothing to another server under the same address until the owner trusts it', async () => {
    const password = testPassword()
    const first = await start({ password })
    const { port } = first
    const { id } = await vault.save({ computer: serverAt(port), secretValue: password })
    expect(await tryComputer(id, vault.store)).toMatchObject({ ok: true })
    await first.close()
    closeAllComputers()

    const second = await start({ password, port })
    expect(await tryComputer(id, vault.store)).toEqual({
      ok: false, words: PELAGO_COMPUTER_PROBLEMS.host_key_changed, problem: 'identity_changed'
    })
    expect(second.signIns).toBe(0)
    await vault.save({ id, computer: serverAt(port) })
    expect(await tryComputer(id, vault.store)).toMatchObject({ ok: true })
    expect(await hostKeyKept()).toBe(second.hostKey)
  })

  it('gives up on a server that never answers', async () => {
    const { createServer } = await import('node:net')
    const silent = createServer(() => undefined)
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve))
    const address = silent.address()
    const port = typeof address === 'object' && address ? address.port : 0
    await expect(
      signInToComputer(
        { entryId: 'v', computer: serverAt(port), secret: testPassword(), passphrase: null }, 300
      )
    ).rejects.toThrow(PELAGO_COMPUTER_PROBLEMS.timed_out)
    silent.close()
  })

  it('has nothing to try without a server or a password', async () => {
    const noSecret = await vault.save({ computer: serverAt(22) })
    expect(await tryComputer(noSecret.id, vault.store)).toEqual({
      ok: false, words: PELAGO_COMPUTER_PROBLEMS.missing_secret, problem: 'secret_missing'
    })
    expect(await tryComputer('gone', vault.store)).toMatchObject({ ok: false })
  })

  it.skipIf(process.platform === 'win32')('reads what a real shell says', async () => {
    const password = testPassword()
    const server = await start({ password, answer: inShell })
    const { id } = await vault.save({ computer: serverAt(server.port), secretValue: password })
    const { words } = await tryComputer(id, vault.store)
    expect(words).toMatch(/^.+ \u00b7 \d+ CPU \u00b7 [\d.]+ GB RAM \u00b7 [\d.]+ GB free$/)
  })

  it('does not repeat control characters or a wall of text of the server', () => {
    expect(machineWords(`name=\u001b[31m${'x'.repeat(500)}\ncores=1`)).toMatch(/^\[31mx{76} \u00b7 1 CPU$/)
    expect(machineWords('')).toBe('System not recognized')
  })
})
