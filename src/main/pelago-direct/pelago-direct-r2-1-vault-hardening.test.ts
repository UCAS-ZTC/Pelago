// Security-audit hardening regression tests for R2-1 Vault Proxy (OAuth2 rotation, FlateDecode/UTF-16, IPv6, save_response_to).
import { createServer, type Server } from 'node:http'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { setSecretStore } from '../../shared/secure-storage/secret-store'
import { isPrivateOrLoopbackHostname } from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import {
  createPelagoCredentialVaultStore,
  type PelagoCredentialVaultStore
} from '../bots/pelago-vault/pelago-credential-vault-store'
import type { DirectToolRunContext } from './pelago-direct-tool-runner'
import { runVaultConnectivityTest } from './pelago-direct-vault-connectivity'
import {
  execDirectVaultHttpRequest,
  execDirectVaultListCredentials,
  precheckVaultProxyAccess
} from './pelago-direct-vault-executor'
import { invalidateVaultOAuthTokenCache } from './pelago-direct-vault-oauth'

const SECRET_PREFIX = 'enc-v1:'
const PRIMARY_SECRET = 'plg_r21_hard_pri_9911'
const SECONDARY_SECRET = 'plg_r21_hard_ref_8822'
const VALID_PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf8')

function installTestKeychain(): void {
  setSecretStore({
    isEncryptionAvailable: () => true,
    mockKeychain: () => false,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain', backend: 'dpapi' }),
    encryptString: (plain) => Buffer.from(`${SECRET_PREFIX}${plain}`, 'utf8'),
    decryptString: (cipher) => {
      const txt = cipher.toString('utf8')
      if (!txt.startsWith(SECRET_PREFIX)) { throw new Error('corrupt') }
      return txt.slice(SECRET_PREFIX.length)
    }
  })
}

describe('R2-1 Credential Vault Security Audit Hardening Regressions', () => {
  let tmpDir: string
  let deliverablesDir: string
  let vaultStore: PelagoCredentialVaultStore
  let mockServer: Server
  let port: number
  let tokenIssueCount = 0
  let activeAccessToken = 'tok_hard_init'
  let rejectTokenOnce: string | null = null

  beforeAll(async () => {
    mockServer = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        const bodyStr = Buffer.concat(chunks).toString('utf8')
        const path = (req.url ?? '/').split('?', 1)[0] ?? '/'

        if (path === '/oauth/refresh-token') {
          const form = new URLSearchParams(bodyStr)
          const rt = form.get('refresh_token') ?? ''
          const expectedRt = tokenIssueCount === 0 ? SECONDARY_SECRET : `rotated_ref_${tokenIssueCount}`
          if (form.get('grant_type') !== 'refresh_token' || rt !== expectedRt) {
            res.writeHead(400, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ error: 'invalid_grant' }))
            return
          }
          tokenIssueCount += 1
          activeAccessToken = `tok_refreshed_${tokenIssueCount}_xyz88`
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              access_token: activeAccessToken,
              expires_in: 3600,
              refresh_token: `rotated_ref_${tokenIssueCount}`
            })
          )
          return
        }

        if (path === '/oauth/protected') {
          const auth = String(req.headers.authorization ?? '')
          if (rejectTokenOnce && auth === `Bearer ${rejectTokenOnce}`) {
            rejectTokenOnce = null
            res.writeHead(401, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ error: 'token_expired' }))
            return
          }
          if (auth !== `Bearer ${activeAccessToken}`) {
            res.writeHead(401, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ error: 'unauthorized' }))
            return
          }
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: true, data: 'rotated_ok' }))
          return
        }

        if (path === '/download/pdf') {
          res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="Q4.pdf"' })
          res.end(VALID_PDF_BYTES)
          return
        }

        if (path === '/download/flate-leaked-pdf') {
          const compressed = deflateSync(Buffer.from(`BT (${PRIMARY_SECRET}) Tj ET`, 'utf8'))
          const pdf = Buffer.concat([
            Buffer.from('%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode >>\nstream\n', 'utf8'),
            compressed,
            Buffer.from('\nendstream\nendobj\n%%EOF\n', 'utf8')
          ])
          res.writeHead(200, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="flate-leak.pdf"' })
          res.end(pdf)
          return
        }

        if (path === '/download/fake-audio-xml') {
          res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-disposition': 'attachment; filename="payload.xml"' })
          res.end('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
          return
        }

        if (path === '/download/csv') {
          res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8' })
          res.end('dept,revenue\nops,1200\n')
          return
        }

        if (path === '/upload') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end('{"ok":true}')
          return
        }

        if (path === '/graphql') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ data: { viewer: { id: 'usr_1' }, rawBody: bodyStr } }))
          return
        }

        if (path === '/v1/deploy') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ deployed: true }))
          return
        }

        if (path === '/not-modified') {
          res.writeHead(304)
          res.end()
          return
        }

        res.writeHead(404)
        res.end('not found')
      })
    })
    await new Promise<void>((resolve) => {
      mockServer.listen(0, '127.0.0.1', () => {
        const addr = mockServer.address()
        port = typeof addr === 'object' && addr ? addr.port : 0
        resolve()
      })
    })
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => mockServer.close(() => resolve()))
  })

  beforeEach(() => {
    installTestKeychain()
    invalidateVaultOAuthTokenCache()
    tokenIssueCount = 0
    rejectTokenOnce = null
    tmpDir = mkdtempSync(join(tmpdir(), 'pelago-r2-1-hard-'))
    deliverablesDir = join(tmpDir, 'shared-deliverables')
    mkdirSync(deliverablesDir, { recursive: true })
    vaultStore = createPelagoCredentialVaultStore(join(tmpDir, 'vault.enc'))
  })

  afterEach(() => {
    invalidateVaultOAuthTokenCache()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  const makeCtx = (botId: string, deptId: string): DirectToolRunContext => ({
    launchDirectory: tmpDir,
    sessionId: 'sess-hard',
    botId,
    actsForOwner: true,
    writableAllowedDirs: [deliverablesDir],
    resolveCallerVaultScope: async () => ({ botId, departmentIds: [deptId] })
  })

  it('validates IPv6 mapped host rules, preserves rotated refresh tokens across 401, prunes dept cache, and aligns list_credentials', async () => {
    expect(isPrivateOrLoopbackHostname('[::ffff:a000:1]')).toBe(false)
    expect(isPrivateOrLoopbackHostname('[::ffff:a00:1]')).toBe(true)
    expect(isPrivateOrLoopbackHostname('fd00::1')).toBe(true)
    expect(isPrivateOrLoopbackHostname('::1')).toBe(true)

    await vaultStore.upsertEntry({
      label: 'Rotated Refresh API',
      alias: 'rot_refresh',
      category: 'dev_service',
      serviceName: 'OAuthSvc',
      loginIdentifier: 'pub-client',
      secondarySecret: SECONDARY_SECRET,
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-ops'],
      proxy: {
        enabled: true,
        allowedHosts: [`127.0.0.1:${port}`],
        authScheme: 'oauth2_refresh_token',
        allowWriteMethods: false,
        allowPrivateNetwork: true,
        oauth2: { tokenUrl: `http://127.0.0.1:${port}/oauth/refresh-token`, clientAuthMethod: 'body' }
      }
    })
    const opsCtx = makeCtx('bot-ops', 'dept-ops')
    const first = await execDirectVaultHttpRequest(
      { credential_ref: 'rot_refresh', url: `http://127.0.0.1:${port}/oauth/protected` },
      opsCtx,
      [],
      { vaultStore }
    )
    expect(first.isError).toBe(false)
    rejectTokenOnce = activeAccessToken
    const second = await execDirectVaultHttpRequest(
      { credential_ref: 'rot_refresh', url: `http://127.0.0.1:${port}/oauth/protected` },
      opsCtx,
      [],
      { vaultStore }
    )
    expect(second.isError).toBe(false)
    expect(tokenIssueCount).toBe(2)

    await vaultStore.upsertEntry({
      label: 'Meta Only Entry',
      alias: 'meta_only',
      category: 'other',
      serviceName: 'Notes',
      loginIdentifier: 'user',
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-ops']
    })
    const listed = await execDirectVaultListCredentials(opsCtx, [], vaultStore)
    expect(listed.isError).toBe(false)
    const parsedList = JSON.parse(listed.text) as { credentials: { alias: string; mcpRef: string | null }[] }
    expect(parsedList.credentials.find((c) => c.alias === 'rot_refresh')?.mcpRef).toBe('${vault:rot_refresh:secondary}')
    expect(parsedList.credentials.find((c) => c.alias === 'meta_only')?.mcpRef).toBeNull()

    expect(await vaultStore.pruneDeletedDepartmentAcl('dept-ops')).toBeGreaterThanOrEqual(1)
    const afterPrune = await execDirectVaultHttpRequest(
      { credential_ref: 'rot_refresh', url: `http://127.0.0.1:${port}/oauth/protected` },
      opsCtx,
      [],
      { vaultStore }
    )
    expect(afterPrune.isError).toBe(true)
  })

  it('blocks FlateDecode PDF & UTF-16LE exfiltration, fake audio XML, overwrite/ext mismatch, honors CSV save_response_to & 304', async () => {
    await vaultStore.upsertEntry({
      label: 'Hardened IO API',
      alias: 'io_api',
      category: 'dev_service',
      serviceName: 'IOSvc',
      loginIdentifier: 'io-bot',
      secretValue: PRIMARY_SECRET,
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-sec'],
      proxy: {
        enabled: true,
        allowedHosts: [`127.0.0.1:${port}`],
        authScheme: 'bearer',
        allowWriteMethods: true,
        allowPrivateNetwork: true
      }
    })
    const secCtx = makeCtx('bot-sec', 'dept-sec')
    const flateLeak = await execDirectVaultHttpRequest(
      { credential_ref: 'io_api', url: `http://127.0.0.1:${port}/download/flate-leaked-pdf` },
      secCtx,
      [PRIMARY_SECRET],
      { vaultStore }
    )
    expect(flateLeak.isError).toBe(true)
    expect(flateLeak.text).toMatch(/credential material/i)

    const fakeXml = await execDirectVaultHttpRequest(
      { credential_ref: 'io_api', url: `http://127.0.0.1:${port}/download/fake-audio-xml` },
      secCtx,
      [PRIMARY_SECRET],
      { vaultStore }
    )
    expect(fakeXml.isError).toBe(true)

    const badExtSave = await execDirectVaultHttpRequest(
      { credential_ref: 'io_api', url: `http://127.0.0.1:${port}/download/pdf`, save_response_to: join(deliverablesDir, 'evil.py') },
      secCtx,
      [PRIMARY_SECRET],
      { vaultStore }
    )
    expect(badExtSave.isError).toBe(true)

    const existingPdf = join(deliverablesDir, 'existing.pdf')
    writeFileSync(existingPdf, VALID_PDF_BYTES)
    const overwriteAttempt = await execDirectVaultHttpRequest(
      { credential_ref: 'io_api', url: `http://127.0.0.1:${port}/download/pdf`, save_response_to: existingPdf },
      secCtx,
      [PRIMARY_SECRET],
      { vaultStore }
    )
    expect(overwriteAttempt.isError).toBe(true)
    expect(overwriteAttempt.text).toMatch(/overwrite/i)

    const csvPath = join(deliverablesDir, 'summary.csv')
    const csvSave = await execDirectVaultHttpRequest(
      { credential_ref: 'io_api', url: `http://127.0.0.1:${port}/download/csv`, save_response_to: csvPath },
      secCtx,
      [PRIMARY_SECRET],
      { vaultStore }
    )
    expect(csvSave.isError).toBe(false)
    expect(readFileSync(csvPath, 'utf8')).toContain('ops,1200')

    const utf16Secret = Buffer.concat([
      Buffer.from([0xff, 0xfe]),
      Buffer.from(`secret=${PRIMARY_SECRET}\n`, 'utf16le')
    ])
    writeFileSync(join(tmpDir, 'utf16-leak.txt'), utf16Secret)
    const utf16Upload = await execDirectVaultHttpRequest(
      { credential_ref: 'io_api', url: `http://127.0.0.1:${port}/upload`, method: 'POST', upload_files: [{ field_name: 'file', path: 'utf16-leak.txt' }] },
      secCtx,
      [PRIMARY_SECRET],
      { vaultStore }
    )
    expect(utf16Upload.isError).toBe(true)

    const notMod = await execDirectVaultHttpRequest(
      { credential_ref: 'io_api', url: `http://127.0.0.1:${port}/not-modified` },
      secCtx,
      [PRIMARY_SECRET],
      { vaultStore }
    )
    expect(notMod.isError).toBe(false)
    expect(notMod.text).toContain('HTTP 304')
  })

  it('blocks read-only GraphQL POST on non-GraphQL REST paths (C1) and canonicalizes duplicate JSON keys (C2)', async () => {
    await vaultStore.upsertEntry({
      label: 'Linear RO',
      alias: 'linear_ro_c1',
      category: 'dev_service',
      serviceName: 'Linear',
      loginIdentifier: 'linear-ws',
      secretValue: PRIMARY_SECRET,
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-ops'],
      proxy: {
        enabled: true,
        allowedHosts: [`127.0.0.1:${port}`],
        authScheme: 'header',
        headerName: 'Authorization',
        allowWriteMethods: false,
        allowReadOnlyGraphql: true,
        allowPrivateNetwork: true
      }
    })
    const opsCtx = makeCtx('bot-ops', 'dept-ops')
    const gqlArgs = {
      credential_ref: 'linear_ro_c1',
      url: `http://127.0.0.1:${port}/graphql`,
      method: 'POST',
      body: JSON.stringify({ query: 'query Viewer { viewer { id } }' })
    }
    const restBypassArgs = { ...gqlArgs, url: `http://127.0.0.1:${port}/v1/deploy` }
    expect((await precheckVaultProxyAccess({ args: restBypassArgs, ctx: opsCtx, baseSecrets: [], vaultStore })).ok).toBe(false)
    expect((await execDirectVaultHttpRequest(restBypassArgs, opsCtx, [PRIMARY_SECRET], { vaultStore })).isError).toBe(true)
    const connBypass = await runVaultConnectivityTest(
      {
        testUrl: `http://127.0.0.1:${port}/v1/deploy`,
        method: 'POST',
        body: JSON.stringify({ query: 'query { viewer { id } }' }),
        secretValue: PRIMARY_SECRET,
        proxy: {
          enabled: true,
          allowedHosts: [`127.0.0.1:${port}`],
          authScheme: 'bearer',
          allowPrivateNetwork: true,
          allowReadOnlyGraphql: true
        }
      },
      { vaultStore, baseSecrets: [PRIMARY_SECRET] }
    )
    expect(connBypass.ok).toBe(false)

    // C2: duplicate JSON keys are canonicalized so earlier mutation never reaches upstream.
    const dupBody = '{"query":"mutation { nuke }","query":"query { viewer { id } }"}'
    const canonRun = await execDirectVaultHttpRequest(
      { ...gqlArgs, body: dupBody },
      opsCtx,
      [PRIMARY_SECRET],
      { vaultStore }
    )
    expect(canonRun.isError).toBe(false)
    expect(canonRun.text).not.toContain('nuke')
  })
})
