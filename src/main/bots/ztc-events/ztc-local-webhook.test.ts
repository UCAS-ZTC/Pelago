// Security tests for R2-25 & R2-06: ZtcLocalWebhookServer safeStorage token sealing, legacy plaintext migration, active secret scrubbing, Host 421, prototype pollution 400, and loopback port registration.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  _resetSecretStoreForTests,
  setSecretStore
} from '../../../shared/secure-storage/secret-store'
import { isInternalLoopbackControlPort } from '../../pelago-direct/internal-loopback-ports'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-vault-secrets'
import { ZtcLocalWebhookServer } from './ztc-local-webhook'

const tempDirs: string[] = []
const servers: ZtcLocalWebhookServer[] = []

function installMockSafeStorage(): void {
  setSecretStore({
    isEncryptionAvailable: () => true,
    encryptString: (plain) => Buffer.from(`SEALED::${Buffer.from(plain, 'utf8').toString('hex')}`, 'utf8'),
    decryptString: (cipher) => {
      const text = cipher.toString('utf8')
      if (!text.startsWith('SEALED::')) {
        throw new Error('corrupt cipher')
      }
      return Buffer.from(text.slice('SEALED::'.length), 'hex').toString('utf8')
    },
    describeProtectionGap: () => null
  })
}

function sendRawPost(
  port: number,
  path: string,
  headers: Record<string, string>,
  body: string
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path, method: 'POST', headers },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
        )
      }
    )
    req.on('error', reject)
    req.end(body)
  })
}

beforeEach(() => {
  installMockSafeStorage()
})

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()?.dispose()
  }
  _resetSecretStoreForTests()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('R2-25 ZtcLocalWebhookServer safeStorage sealing, migration, scrubber & HTTP hardening', () => {
  it('seals bearer token via SecretStore (zero plaintext in JSON), migrates legacy plaintext config, integrates into vault secret scrubber, and hardens Host/JSON/port', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-r2-25-webhook-'))
    tempDirs.push(dir)

    // 1. Seed a legacy plaintext ztc-local-webhook.json and boot via startIfEnabled() -> auto-migrates!
    const legacyToken = 'legacy_plain_webhook_bearer_token_0123456789abcdef'
    writeFileSync(
      join(dir, 'ztc-local-webhook.json'),
      JSON.stringify({ enabled: true, port: 0, token: legacyToken }, null, 2),
      'utf8'
    )

    const received: unknown[] = []
    const srv = new ZtcLocalWebhookServer({
      userDataPath: () => dir,
      onEvent: async (ev) => {
        received.push(ev)
        return { accepted: true }
      }
    })
    servers.push(srv)
    await srv.startIfEnabled()

    const status = await srv.status(true)
    expect(status.listening).toBe(true)
    expect(status.token).toBe(legacyToken)
    expect(status.port).not.toBeNull()
    const port = status.port!
    expect(port).toBeGreaterThan(0)
    expect(isInternalLoopbackControlPort(port)).toBe(true)

    // JSON file MUST NOT contain plaintext token after migration!
    const migratedJson = readFileSync(join(dir, 'ztc-local-webhook.json'), 'utf8')
    expect(migratedJson).not.toContain(legacyToken)
    expect(JSON.parse(migratedJson)).toEqual({ enabled: true, port: 0 })

    // Sealed .enc file MUST start with encrypted prefix and NOT contain raw token!
    const sealedFile = readFileSync(join(dir, 'ztc-local-webhook-token.enc'), 'utf8')
    expect(sealedFile.startsWith('ztc-local-webhook-v1:encrypted:')).toBe(true)
    expect(sealedFile).not.toContain(legacyToken)

    // 2. Active webhook token is included in collectActiveModelFabricVaultSecrets() and scrubbed cleanly!
    const activeSecrets = await collectActiveModelFabricVaultSecrets()
    expect(activeSecrets).toContain(legacyToken)
    const scrubbed = scrubDirectToolText(`Authorization: Bearer ${legacyToken}`, activeSecrets)
    expect(scrubbed).not.toContain(legacyToken)

    // 3. Invalid/non-loopback Host header returns HTTP 421 Misdirected Request!
    const badHost = await sendRawPost(
      port,
      '/events/local.webhook',
      {
        host: `evil.example:${port}`,
        authorization: `Bearer ${legacyToken}`,
        'content-type': 'application/json'
      },
      JSON.stringify({ hello: 'world' })
    )
    expect(badHost.status).toBe(421)

    // 4. Prototype-pollution JSON key returns HTTP 400!
    const protoPollute = await sendRawPost(
      port,
      '/events/local.webhook',
      {
        host: `127.0.0.1:${port}`,
        authorization: `Bearer ${legacyToken}`,
        'content-type': 'application/json'
      },
      '{"__proto__":{"polluted":true},"topic":"x"}'
    )
    expect(protoPollute.status).toBe(400)
    expect(received).toHaveLength(0)

    // 5. Legitimate loopback POST succeeds!
    const validReq = await sendRawPost(
      port,
      '/events/local.webhook.deploy',
      {
        host: `127.0.0.1:${port}`,
        authorization: `Bearer ${legacyToken}`,
        'content-type': 'application/json'
      },
      JSON.stringify({ commit: 'abc123' })
    )
    expect(validReq.status).toBe(200)
    expect(received).toHaveLength(1)

    // 6. Rotating token updates sealed file without writing plaintext to JSON!
    const rotated = await srv.configure({ enabled: true, port: 0, rotateToken: true })
    expect(rotated.token).toBeTruthy()
    expect(rotated.token).not.toBe(legacyToken)
    expect(readFileSync(join(dir, 'ztc-local-webhook.json'), 'utf8')).not.toContain(rotated.token!)
    expect(await collectActiveModelFabricVaultSecrets()).toContain(rotated.token!)

    // 7. Stopping unregisters internal loopback control port.
    expect(rotated.port).not.toBeNull()
    const nextPort = rotated.port!
    expect(isInternalLoopbackControlPort(nextPort)).toBe(true)
    await srv.stop()
    expect(isInternalLoopbackControlPort(nextPort)).toBe(false)
  })
})
