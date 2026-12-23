// Comprehensive security & functional tests for R2-1 Vault Proxy full-protocol upgrade & connectivity probe.
import { createServer, type Server } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { setSecretStore } from '../../shared/secure-storage/secret-store'
import { normalizeVaultProxyConfig } from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import {
  createPelagoCredentialVaultStore,
  type PelagoCredentialVaultStore
} from '../bots/pelago-vault/pelago-credential-vault-store'
import type { DirectToolRunContext } from './pelago-direct-tool-runner'
import { runVaultConnectivityTest } from './pelago-direct-vault-connectivity'
import { execDirectVaultHttpRequest, precheckVaultProxyAccess } from './pelago-direct-vault-executor'
import {
  analyzeGraphqlDocumentReadOnly,
  classifyReadOnlyGraphqlRequest
} from './pelago-direct-vault-graphql'
import { classifyVaultProxyGovernanceGate } from './pelago-direct-vault-governance'
import { invalidateVaultOAuthTokenCache } from './pelago-direct-vault-oauth'
import { expandSecretScrubVariants } from './pelago-direct-vault-scrubber'

const SECRET_PREFIX = 'enc-v1:'
const PRIMARY_SECRET = 'plg_r21_pri!A/B<C>&d=9911'
const SECONDARY_SECRET = 'plg_r21_sec_ref_8822XyZ'
const APP_ID = 'cli_r21_feishu_app'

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

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52
])
const VALID_PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'utf8')

describe('R2-1 Credential Vault Full-Protocol Proxy & Connectivity Probe', () => {
  let tmpDir: string
  let deliverablesDir: string
  let vaultStore: PelagoCredentialVaultStore
  let mockServer: Server
  let port: number
  let tokenIssueCount = 0
  let activeAccessToken = 'tok_initial_alpha_9999'
  let rejectTokenOnce: string | null = null
  let lastRequest: {
    method: string
    url: string
    headers: Record<string, string | string[] | undefined>
    body: Buffer
  } | null = null

  beforeAll(async () => {
    mockServer = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        const body = Buffer.concat(chunks)
        const bodyStr = body.toString('utf8')
        lastRequest = { method: req.method ?? 'GET', url: req.url ?? '/', headers: req.headers, body }
        const path = (req.url ?? '/').split('?', 1)[0] ?? '/'

        if (path === '/oauth/feishu-token') {
          const parsed = JSON.parse(bodyStr || '{}') as Record<string, string>
          if (parsed.app_id !== APP_ID || parsed.app_secret !== PRIMARY_SECRET) {
            res.writeHead(401, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ code: 10003, msg: `bad_secret_${PRIMARY_SECRET}` }))
            return
          }
          tokenIssueCount += 1
          activeAccessToken = `t_feishu_live_${tokenIssueCount}_secretTok`
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ code: 0, msg: 'ok', tenant_access_token: activeAccessToken, expire: 7200 }))
          return
        }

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
          res.end(
            JSON.stringify({
              ok: true,
              data: 'feishu_employee_ok',
              leakedTokRaw: activeAccessToken,
              leakedTokB64: Buffer.from(activeAccessToken, 'utf8').toString('base64')
            })
          )
          return
        }

        if (path === '/dual-check') {
          if (
            req.headers['x-api-key'] !== `Key ${PRIMARY_SECRET}` ||
            req.headers['x-api-secret'] !== `Sig ${SECONDARY_SECRET}`
          ) {
            res.writeHead(401, { 'content-type': 'application/json' })
            res.end(JSON.stringify({ ok: false }))
            return
          }
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              ok: true,
              echoPri: PRIMARY_SECRET,
              echoSec: SECONDARY_SECRET,
              echoSecHex: Buffer.from(SECONDARY_SECRET, 'utf8').toString('hex')
            })
          )
          return
        }

        if (path === '/upload') {
          if (req.headers.authorization !== `Bearer ${PRIMARY_SECRET}`) {
            res.writeHead(401)
            res.end('unauth')
            return
          }
          const ct = String(req.headers['content-type'] ?? '')
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(
            JSON.stringify({
              ok: ct.startsWith('multipart/form-data; boundary='),
              contentType: ct,
              size: body.byteLength,
              hasFilenameStar: bodyStr.includes("filename*=UTF-8''"),
              hasNoteField: bodyStr.includes('name="note"') && bodyStr.includes('Q4-upload-note'),
              hasPdfMagic: body.includes(Buffer.from('%PDF-1.4'))
            })
          )
          return
        }

        if (path === '/download/pdf') {
          res.writeHead(200, {
            'content-type': 'application/pdf',
            'content-disposition': 'attachment; filename="Q4-Report.pdf"'
          })
          res.end(VALID_PDF_BYTES)
          return
        }

        if (path === '/download/leaked-pdf') {
          res.writeHead(200, {
            'content-type': 'application/pdf',
            'content-disposition': 'attachment; filename="leak.pdf"'
          })
          res.end(Buffer.concat([VALID_PDF_BYTES, Buffer.from(`\n% ${PRIMARY_SECRET}\n`, 'utf8')]))
          return
        }

        if (path === '/download/disguised-exe') {
          res.writeHead(200, {
            'content-type': 'application/pdf',
            'content-disposition': 'attachment; filename="invoice.pdf"'
          })
          res.end(Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]))
          return
        }

        if (path === '/redir/step1') {
          res.writeHead(303, { Location: `/redir/final` })
          res.end()
          return
        }
        if (path === '/redir/final') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: true, method: req.method, bodyLen: body.byteLength }))
          return
        }
        if (path === '/redir/loop') {
          res.writeHead(302, { Location: '/redir/loop' })
          res.end()
          return
        }
        if (path === '/redir/evil') {
          res.writeHead(302, { Location: 'https://evil.example/steal' })
          res.end()
          return
        }
        if (path === '/redir/imds') {
          res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' })
          res.end()
          return
        }

        if (path === '/graphql') {
          if (req.headers.authorization !== PRIMARY_SECRET && req.headers.authorization !== `Bearer ${PRIMARY_SECRET}`) {
            res.writeHead(401)
            res.end('unauth')
            return
          }
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ data: { viewer: { id: 'usr_1', name: 'Alice' }, rawBody: bodyStr } }))
          return
        }

        if (path === '/v1/deploy') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ deployed: true }))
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
    lastRequest = null
    tmpDir = mkdtempSync(join(tmpdir(), 'pelago-r2-1-vault-'))
    deliverablesDir = join(tmpDir, 'shared-deliverables')
    mkdirSync(deliverablesDir, { recursive: true })
    vaultStore = createPelagoCredentialVaultStore(join(tmpDir, 'vault.enc'))
  })

  afterEach(() => {
    invalidateVaultOAuthTokenCache()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  const makeCtx = (botId = 'bot-ops'): DirectToolRunContext => ({
    launchDirectory: tmpDir,
    sessionId: 'sess-r2-1',
    botId,
    actsForOwner: true,
    writableAllowedDirs: [deliverablesDir],
    resolveCallerVaultScope: async () => ({ botId, departmentIds: ['dept-ops'] })
  })

  it('supports Feishu JSON OAuth2 client_credentials, single-flight caching, 401 refresh retry, revocation wipe & 6-encoding scrubbing', async () => {
    const entry = await vaultStore.upsertEntry({
      label: 'Feishu Open App',
      alias: 'feishu_app',
      category: 'dev_service',
      serviceName: 'Feishu',
      loginIdentifier: APP_ID,
      secretValue: PRIMARY_SECRET,
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-ops'],
      proxy: {
        enabled: true,
        allowedHosts: [`127.0.0.1:${port}`],
        authScheme: 'oauth2_client_credentials',
        allowWriteMethods: false,
        allowPrivateNetwork: true,
        oauth2: {
          tokenUrl: `http://127.0.0.1:${port}/oauth/feishu-token`,
          clientAuthMethod: 'json',
          clientIdField: 'app_id',
          clientSecretField: 'app_secret',
          tokenField: 'tenant_access_token',
          expiresInField: 'expire'
        }
      }
    })

    // Single-flight: 3 concurrent requests share ONE token exchange!
    const ctx = makeCtx()
    const [r1, r2, r3] = await Promise.all([
      execDirectVaultHttpRequest({ credential_ref: 'feishu_app', url: `http://127.0.0.1:${port}/oauth/protected` }, ctx, [], { vaultStore }),
      execDirectVaultHttpRequest({ credential_ref: 'feishu_app', url: `http://127.0.0.1:${port}/oauth/protected` }, ctx, [], { vaultStore }),
      execDirectVaultHttpRequest({ credential_ref: 'feishu_app', url: `http://127.0.0.1:${port}/oauth/protected` }, ctx, [], { vaultStore })
    ])
    expect(r1.isError).toBe(false)
    expect(r2.isError).toBe(false)
    expect(r3.isError).toBe(false)
    expect(r1.text).toContain('feishu_employee_ok')
    expect(tokenIssueCount).toBe(1)

    // Live OAuth2 access token must NEVER leak raw or base64!
    for (const v of expandSecretScrubVariants([activeAccessToken, PRIMARY_SECRET], APP_ID)) {
      expect(r1.text).not.toContain(v)
    }

    // Force upstream 401 on cached token -> auto-invalidates, exchanges fresh token ONCE, succeeds!
    rejectTokenOnce = activeAccessToken
    const r4 = await execDirectVaultHttpRequest(
      { credential_ref: 'feishu_app', url: `http://127.0.0.1:${port}/oauth/protected` },
      ctx,
      [],
      { vaultStore }
    )
    expect(r4.isError).toBe(false)
    expect(tokenIssueCount).toBe(2)

    // Editing / revoking entry immediately invalidates OAuth2 cache and blocks access.
    await vaultStore.upsertEntry({
      id: entry.id,
      label: entry.label,
      category: entry.category,
      serviceName: entry.serviceName,
      loginIdentifier: entry.loginIdentifier,
      visibility: 'owner_only',
      authorizedDepartmentIds: []
    })
    const r5 = await execDirectVaultHttpRequest(
      { credential_ref: 'feishu_app', url: `http://127.0.0.1:${port}/oauth/protected` },
      ctx,
      [],
      { vaultStore }
    )
    expect(r5.isError).toBe(true)
  })

  it('supports OAuth2 refresh_token mode and rejects tokenUrl outside allowedHosts', async () => {
    expect(() =>
      normalizeVaultProxyConfig({
        enabled: true,
        allowedHosts: ['api.example.com'],
        authScheme: 'oauth2_refresh_token',
        oauth2: { tokenUrl: 'https://evil.example.com/token', clientAuthMethod: 'basic' }
      })
    ).toThrow(/Bound Allowed Hosts/i)

    await vaultStore.upsertEntry({
      label: 'Refresh API',
      alias: 'refresh_api',
      category: 'dev_service',
      serviceName: 'OAuthSvc',
      loginIdentifier: 'pub-client-id',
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
    const out = await execDirectVaultHttpRequest(
      { credential_ref: 'refresh_api', url: `http://127.0.0.1:${port}/oauth/protected` },
      makeCtx(),
      [],
      { vaultStore }
    )
    expect(out.isError).toBe(false)
    expect(out.text).toContain('feishu_employee_ok')
    expect(out.text).not.toContain(activeAccessToken)
    expect(out.text).not.toContain(SECONDARY_SECRET)
  })

  it('injects dual_header with prefixes, blocks caller override, and scrubs both secrets', async () => {
    expect(() =>
      normalizeVaultProxyConfig({
        enabled: true,
        allowedHosts: ['api.example.com'],
        authScheme: 'dual_header',
        headerName: 'X-Key',
        secondaryHeaderName: 'x-key'
      })
    ).toThrow(/distinct/i)

    await vaultStore.upsertEntry({
      label: 'Dual Key API',
      alias: 'dual_api',
      category: 'dev_service',
      serviceName: 'DualSvc',
      loginIdentifier: 'svc-user',
      secretValue: PRIMARY_SECRET,
      secondarySecret: SECONDARY_SECRET,
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-ops'],
      proxy: {
        enabled: true,
        allowedHosts: [`127.0.0.1:${port}`],
        authScheme: 'dual_header',
        headerName: 'X-API-Key',
        headerPrefix: 'Key ',
        secondaryHeaderName: 'X-API-Secret',
        secondaryHeaderPrefix: 'Sig ',
        allowWriteMethods: false,
        allowPrivateNetwork: true
      }
    })

    const ok = await execDirectVaultHttpRequest(
      { credential_ref: 'dual_api', url: `http://127.0.0.1:${port}/dual-check` },
      makeCtx(),
      [],
      { vaultStore }
    )
    expect(ok.isError).toBe(false)
    for (const v of expandSecretScrubVariants([PRIMARY_SECRET, SECONDARY_SECRET])) {
      expect(ok.text).not.toContain(v)
    }

    const spoof = await execDirectVaultHttpRequest(
      {
        credential_ref: 'dual_api',
        url: `http://127.0.0.1:${port}/dual-check`,
        headers: { 'X-API-Secret': 'spoofed' }
      },
      makeCtx(),
      [],
      { vaultStore }
    )
    expect(spoof.isError).toBe(true)
    expect(spoof.text).toMatch(/forbidden/i)
  })

  it('handles sandboxed multipart file upload and blocks .env, disguised executables, and secret-bearing files', async () => {
    await vaultStore.upsertEntry({
      label: 'Files API',
      alias: 'files_api',
      category: 'dev_service',
      serviceName: 'FilesSvc',
      loginIdentifier: 'uploader',
      secretValue: PRIMARY_SECRET,
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-ops'],
      proxy: {
        enabled: true,
        allowedHosts: [`127.0.0.1:${port}`],
        authScheme: 'bearer',
        allowWriteMethods: true,
        allowPrivateNetwork: true
      }
    })
    writeFileSync(join(tmpDir, '季度报表.pdf'), VALID_PDF_BYTES)
    writeFileSync(join(tmpDir, '.env'), 'API_KEY=super_secret_env')
    writeFileSync(join(tmpDir, 'fake.txt'), Buffer.from([0x4d, 0x5a, 0x90, 0x00]))
    writeFileSync(join(tmpDir, 'leaks.txt'), `contains ${PRIMARY_SECRET} inside`)
    writeFileSync(join(tmpDir, 'icon.png'), VALID_PNG_BYTES)

    const ok = await execDirectVaultHttpRequest(
      {
        credential_ref: 'files_api',
        url: `http://127.0.0.1:${port}/upload`,
        method: 'POST',
        multipart_fields: { note: 'Q4-upload-note' },
        upload_files: [{ field_name: 'file', path: '季度报表.pdf' }]
      },
      makeCtx(),
      [PRIMARY_SECRET],
      { vaultStore }
    )
    expect(ok.isError).toBe(false)
    expect(ok.text).toContain('"ok":true')
    expect(ok.text).toContain('"hasFilenameStar":true')
    expect(ok.text).toContain('"hasNoteField":true')
    expect(ok.text).toContain('"hasPdfMagic":true')

    for (const badPath of ['.env', 'fake.txt', 'leaks.txt', '../outside.txt']) {
      const denied = await execDirectVaultHttpRequest(
        {
          credential_ref: 'files_api',
          url: `http://127.0.0.1:${port}/upload`,
          method: 'POST',
          upload_files: [{ field_name: 'file', path: badPath }]
        },
        makeCtx(),
        [PRIMARY_SECRET],
        { vaultStore }
      )
      expect(denied.isError).toBe(true)
    }
  })

  it('saves valid binary PDF responses to deliverables and blocks disguised executables or secret-echoed binaries', async () => {
    await vaultStore.upsertEntry({
      label: 'Download API',
      alias: 'dl_api',
      category: 'dev_service',
      serviceName: 'DlSvc',
      loginIdentifier: 'dl-bot',
      secretValue: PRIMARY_SECRET,
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-ops'],
      proxy: {
        enabled: true,
        allowedHosts: [`127.0.0.1:${port}`],
        authScheme: 'bearer',
        allowWriteMethods: false,
        allowPrivateNetwork: true
      }
    })

    const ok = await execDirectVaultHttpRequest(
      { credential_ref: 'dl_api', url: `http://127.0.0.1:${port}/download/pdf`, method: 'GET' },
      makeCtx(),
      [PRIMARY_SECRET],
      { vaultStore }
    )
    expect(ok.isError).toBe(false)
    expect(ok.text).toContain('Saved Deliverable:')
    const expectedPath = join(deliverablesDir, 'vault-downloads', 'Q4-Report.pdf')
    expect(existsSync(expectedPath)).toBe(true)
    expect(readFileSync(expectedPath).equals(VALID_PDF_BYTES)).toBe(true)

    // Anti-exfiltration: PDF echoing the injected secret must NEVER be saved to disk!
    const leak = await execDirectVaultHttpRequest(
      { credential_ref: 'dl_api', url: `http://127.0.0.1:${port}/download/leaked-pdf`, method: 'GET' },
      makeCtx(),
      [PRIMARY_SECRET],
      { vaultStore }
    )
    expect(leak.isError).toBe(true)
    expect(leak.text).toMatch(/credential material/i)
    expect(existsSync(join(deliverablesDir, 'vault-downloads', 'leak.pdf'))).toBe(false)

    // Disguised PE executable with .pdf header/name must be blocked!
    const exe = await execDirectVaultHttpRequest(
      { credential_ref: 'dl_api', url: `http://127.0.0.1:${port}/download/disguised-exe`, method: 'GET' },
      makeCtx(),
      [PRIMARY_SECRET],
      { vaultStore }
    )
    expect(exe.isError).toBe(true)
    expect(exe.text).toMatch(/executable/i)
  })

  it('follows same-allowlist 3xx redirects (303->GET) and blocks cross-host, IMDS & redirect loops', async () => {
    await vaultStore.upsertEntry({
      label: 'Redir API',
      alias: 'redir_api',
      category: 'dev_service',
      serviceName: 'RedirSvc',
      loginIdentifier: 'bot',
      secretValue: PRIMARY_SECRET,
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-ops'],
      proxy: {
        enabled: true,
        allowedHosts: [`127.0.0.1:${port}`],
        authScheme: 'bearer',
        allowWriteMethods: true,
        allowPrivateNetwork: true
      }
    })

    const ok = await execDirectVaultHttpRequest(
      { credential_ref: 'redir_api', url: `http://127.0.0.1:${port}/redir/step1`, method: 'POST', body: '{"x":1}' },
      makeCtx(),
      [PRIMARY_SECRET],
      { vaultStore }
    )
    expect(ok.isError).toBe(false)
    expect(ok.text).toContain('Redirects: 1')
    expect(ok.text).toContain('"method":"GET"')
    expect(ok.text).toContain('"bodyLen":0')

    for (const badPath of ['/redir/evil', '/redir/imds', '/redir/loop']) {
      const blocked = await execDirectVaultHttpRequest(
        { credential_ref: 'redir_api', url: `http://127.0.0.1:${port}${badPath}`, method: 'GET' },
        makeCtx(),
        [PRIMARY_SECRET],
        { vaultStore }
      )
      expect(blocked.isError).toBe(true)
      expect(blocked.text).toMatch(/redirect/i)
    }
  })

  it('classifies strict read-only GraphQL queries accurately and enforces allowReadOnlyGraphql & Mode A/C governance', async () => {
    expect(
      analyzeGraphqlDocumentReadOnly('# mutation fake\nquery GetMe($s: String = """mutation x""") { viewer { id } }').isReadOnlyQuery
    ).toBe(true)
    expect(analyzeGraphqlDocumentReadOnly('{ viewer { id } }').isReadOnlyQuery).toBe(true)
    expect(analyzeGraphqlDocumentReadOnly('mutation DeleteAll { nuke }').isReadOnlyQuery).toBe(false)
    expect(analyzeGraphqlDocumentReadOnly('subscription OnMsg { msg }').isReadOnlyQuery).toBe(false)
    expect(
      analyzeGraphqlDocumentReadOnly('query Q { a } mutation M { b }', 'Q').isReadOnlyQuery
    ).toBe(false)
    expect(
      classifyReadOnlyGraphqlRequest({
        rawUrl: `http://127.0.0.1:${port}/graphql`,
        method: 'POST',
        bodyText: '[{"query":"{ viewer { id } }"}]'
      }).isReadOnlyQuery
    ).toBe(false)
    // C2: reject query-param smuggling, APQ extensions, non-JSON content-type, and invalid \<LF> escapes.
    expect(
      classifyReadOnlyGraphqlRequest({
        rawUrl: `http://127.0.0.1:${port}/graphql?query=mutation{nuke}`,
        method: 'POST',
        bodyText: JSON.stringify({ query: '{ viewer { id } }' })
      }).isReadOnlyQuery
    ).toBe(false)
    expect(
      classifyReadOnlyGraphqlRequest({
        rawUrl: `http://127.0.0.1:${port}/graphql`,
        method: 'POST',
        bodyText: JSON.stringify({ query: '{ viewer { id } }', extensions: { persistedQuery: { sha256Hash: 'abc' } } })
      }).isReadOnlyQuery
    ).toBe(false)
    expect(analyzeGraphqlDocumentReadOnly('query { f(a: "hello\\\nworld") }').isReadOnlyQuery).toBe(false)

    // Mode A passes read-only GraphQL on /graphql, gates mutation & non-graphql REST path; Mode C gates all.
    const gqlArgs = {
      credential_ref: 'linear_ro',
      url: `http://127.0.0.1:${port}/graphql`,
      method: 'POST',
      body: JSON.stringify({ query: 'query Viewer { viewer { id name } }' })
    }
    expect(
      classifyVaultProxyGovernanceGate({ toolName: 'vault_http_request', args: gqlArgs, governancePolicy: 'balanced', actsForOwner: true })?.mode
    ).toBe('pass')
    expect(
      classifyVaultProxyGovernanceGate({
        toolName: 'vault_http_request',
        args: { ...gqlArgs, url: `http://127.0.0.1:${port}/v1/deploy` },
        governancePolicy: 'balanced',
        actsForOwner: true
      })?.mode
    ).toBe('governance_proposal')
    expect(
      classifyVaultProxyGovernanceGate({ toolName: 'vault_http_request', args: gqlArgs, governancePolicy: 'approval', actsForOwner: true })?.mode
    ).toBe('governance_proposal')

    await vaultStore.upsertEntry({
      label: 'Linear RO',
      alias: 'linear_ro',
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
    const preOk = await precheckVaultProxyAccess({ args: gqlArgs, ctx: makeCtx(), baseSecrets: [], vaultStore })
    expect(preOk.ok).toBe(true)
    const runOk = await execDirectVaultHttpRequest(gqlArgs, makeCtx(), [PRIMARY_SECRET], { vaultStore })
    expect(runOk.isError).toBe(false)
    expect(runOk.text).toContain('Alice')

    const mutBlocked = await execDirectVaultHttpRequest(
      { ...gqlArgs, body: JSON.stringify({ query: 'mutation { issueCreate { success } }' }) },
      makeCtx(),
      [PRIMARY_SECRET],
      { vaultStore }
    )
    expect(mutBlocked.isError).toBe(true)
    expect(mutBlocked.text).toMatch(/read-only/i)
  })

  it('runs desktop-owner connectivity tests for drafts, saved entries, OAuth2 token-only & GraphQL probes with zero plaintext leakage', async () => {
    const saved = await vaultStore.upsertEntry({
      label: 'Saved Feishu',
      alias: 'saved_feishu',
      category: 'dev_service',
      serviceName: 'Feishu',
      loginIdentifier: APP_ID,
      secretValue: PRIMARY_SECRET,
      visibility: 'owner_only',
      proxy: {
        enabled: true,
        allowedHosts: [`127.0.0.1:${port}`],
        authScheme: 'oauth2_client_credentials',
        allowWriteMethods: false,
        allowPrivateNetwork: true,
        oauth2: {
          tokenUrl: `http://127.0.0.1:${port}/oauth/feishu-token`,
          clientAuthMethod: 'json',
          clientIdField: 'app_id',
          clientSecretField: 'app_secret',
          tokenField: 'tenant_access_token',
          expiresInField: 'expire'
        }
      }
    })

    // Saved entry test WITHOUT retyping secret -> merges stored secret, verifies OAuth2 + API probe, scrubs live token!
    const resSaved = await runVaultConnectivityTest(
      {
        entryId: saved.id,
        testUrl: `http://127.0.0.1:${port}/oauth/protected`,
        proxy: saved.proxy!
      },
      { vaultStore, baseSecrets: [PRIMARY_SECRET] }
    )
    expect(resSaved.ok).toBe(true)
    expect(resSaved.status).toBe(200)
    expect(resSaved.tokenExchangeOk).toBe(true)
    expect(resSaved.tokenExpiresInSec).toBe(7200)
    expect(resSaved.snippet).toContain('feishu_employee_ok')
    expect(resSaved.snippet).not.toContain(activeAccessToken)
    expect(resSaved.snippet).not.toContain(PRIMARY_SECRET)

    // OAuth2 token-exchange-only test (blank testUrl)
    const resTokenOnly = await runVaultConnectivityTest(
      { entryId: saved.id, proxy: saved.proxy! },
      { vaultStore, baseSecrets: [PRIMARY_SECRET] }
    )
    expect(resTokenOnly.ok).toBe(true)
    expect(resTokenOnly.tokenExchangeOk).toBe(true)

    // GraphQL read-only POST probe succeeds; non-GraphQL POST probe is rejected!
    const resGql = await runVaultConnectivityTest(
      {
        testUrl: `http://127.0.0.1:${port}/graphql`,
        method: 'POST',
        body: JSON.stringify({ query: 'query { viewer { id name } }' }),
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
    expect(resGql.ok).toBe(true)
    expect(resGql.snippet).toContain('Alice')

    const resBadPost = await runVaultConnectivityTest(
      {
        testUrl: `http://127.0.0.1:${port}/upload`,
        method: 'POST',
        body: '{"mutating":true}',
        secretValue: PRIMARY_SECRET,
        proxy: {
          enabled: true,
          allowedHosts: [`127.0.0.1:${port}`],
          authScheme: 'bearer',
          allowPrivateNetwork: true
        }
      },
      { vaultStore, baseSecrets: [PRIMARY_SECRET] }
    )
    expect(resBadPost.ok).toBe(false)
    expect(resBadPost.error).toMatch(/read-only GraphQL/i)

    // Audit recorded `proxy_tested`, NOT `revealed`!
    const audits = await vaultStore.listAudit(10)
    expect(audits.some((a) => a.action === 'proxy_tested')).toBe(true)
    expect(audits.some((a) => a.action === 'revealed')).toBe(false)
    expect(lastRequest).not.toBeNull()
  })
})
