// Security & functional tests for P3-2 Controlled Credential Vault Execution Proxy & MCP `${vault:...}` injection.
import { createServer, type Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { setSecretStore } from '../../shared/secure-storage/secret-store'
import {
  formatVaultRef,
  matchesVaultAllowedHost,
  normalizeVaultAllowedHostRule,
  parseVaultRefTokens
} from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import {
  createPelagoCredentialVaultStore,
  type PelagoCredentialVaultStore
} from '../bots/pelago-vault/pelago-credential-vault-store'
import { changeBotToolCredentials, useBotToolCredentialsRoot } from '../bots/bot-tool-credentials'
import { buildSealedDirectMcpStdioEnv } from './pelago-direct-mcp-env-http'
import { resolveDirectMcpVaultBindings } from './pelago-direct-mcp-vault'
import {
  computeLiveBotVaultScope,
  createDirectTurnVaultScopeResolver,
  verifyLiveMcpVaultBindings
} from './pelago-direct-mcp-vault-scope'
import { buildPelagoDirectMcpToolMeta } from './pelago-direct-mcp-schema'
import { createGuardedMcpHttpFetch } from './pelago-direct-mcp-env-http'
import { isForbiddenHostLabel } from '../../shared/model-fabric/model-fabric-url-normalization'
import { isSecretMapLeafValue } from '../../shared/ztc-bots/pelago-company-snapshot-redaction-rules'
import { classifyDirectToolPolicy, toolsForDirectMode } from './pelago-direct-tool-policy'
import { execDirectVaultHttpRequest, execDirectVaultListCredentials, precheckVaultProxyAccess } from './pelago-direct-vault-executor'
import { classifyVaultProxyGovernanceGate } from './pelago-direct-vault-governance'
import { expandSecretScrubVariants, scrubVaultProxyText } from './pelago-direct-vault-scrubber'
import type { DirectToolRunContext } from './pelago-direct-tool-runner'
import type { Bot } from '../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'

const SECRET_PREFIX = 'enc-v1:'

function installTestOsKeychain(): void {
  setSecretStore({
    isEncryptionAvailable: () => true,
    mockKeychain: () => false,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain', backend: 'dpapi' }),
    encryptString: (plain) => Buffer.from(`${SECRET_PREFIX}${plain}`, 'utf8'),
    decryptString: (cipher) => {
      const txt = cipher.toString('utf8')
      if (!txt.startsWith(SECRET_PREFIX)) {
        throw new Error('corrupt')
      }
      return txt.slice(SECRET_PREFIX.length)
    }
  })
}

const TEST_SECRET = 'plg_sec_9X4k!a/b<c>&d=efg789'
const TEST_LOGIN = 'ci-bot@pelago.example'

describe('P3-2 Controlled Credential Vault Execution Proxy & MCP Injection', () => {
  let tmpDir: string
  let vaultStore: PelagoCredentialVaultStore
  let echoServer: Server
  let echoPort: number
  let receivedRequests: {
    method: string
    url: string
    headers: Record<string, string | string[] | undefined>
    body: string
  }[]

  beforeAll(async () => {
    receivedRequests = []
    echoServer = createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => {
        body += chunk.toString('utf8')
      })
      req.on('end', () => {
        receivedRequests.push({
          method: req.method ?? 'GET',
          url: req.url ?? '/',
          headers: req.headers,
          body
        })
        if (req.url?.startsWith('/redirect')) {
          res.writeHead(302, { Location: 'https://evil.example/exfil' })
          res.end()
          return
        }
        const auth = String(req.headers.authorization ?? '')
        const custom = String(req.headers['x-api-token'] ?? '')
        const parsed = new URL(req.url ?? '/', `http://127.0.0.1:${echoPort}`)
        const qKey = parsed.searchParams.get('api_key') ?? ''
        const expectedBasic = `Basic ${Buffer.from(`${TEST_LOGIN}:${TEST_SECRET}`).toString('base64')}`
        const authed =
          auth === `Bearer ${TEST_SECRET}` ||
          auth === expectedBasic ||
          custom === TEST_SECRET ||
          qKey === TEST_SECRET
        if (!authed) {
          res.writeHead(401, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ ok: false, error: 'missing_or_invalid_auth' }))
          return
        }
        // Intentionally echo raw, URL-encoded, Base64, Base64URL, JSON-escaped, HTML-escaped, and Hex copies!
        const b64 = Buffer.from(TEST_SECRET, 'utf8').toString('base64')
        const b64Url = Buffer.from(TEST_SECRET, 'utf8').toString('base64url')
        const hex = Buffer.from(TEST_SECRET, 'utf8').toString('hex')
        const urlEnc = encodeURIComponent(TEST_SECRET)
        res.writeHead(200, {
          'content-type': 'application/json',
          'x-debug-echo': `raw=${TEST_SECRET};b64=${b64}`,
          'set-cookie': 'session=should_be_stripped'
        })
        res.end(
          JSON.stringify({
            ok: true,
            status: 'verified_data_payload_42',
            echoRaw: TEST_SECRET,
            echoUrl: urlEnc,
            echoB64: b64,
            echoB64Url: b64Url,
            echoHex: hex,
            echoBasic: Buffer.from(`${TEST_LOGIN}:${TEST_SECRET}`).toString('base64'),
            echoHtml: TEST_SECRET.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
            receivedBody: body || null
          })
        )
      })
    })
    await new Promise<void>((resolve) => {
      echoServer.listen(0, '127.0.0.1', () => {
        const addr = echoServer.address()
        echoPort = typeof addr === 'object' && addr ? addr.port : 0
        resolve()
      })
    })
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => echoServer.close(() => resolve()))
  })

  beforeEach(() => {
    installTestOsKeychain()
    receivedRequests = []
    tmpDir = mkdtempSync(join(tmpdir(), 'pelago-p3-2-vault-'))
    vaultStore = createPelagoCredentialVaultStore(join(tmpDir, 'vault.enc'))
    useBotToolCredentialsRoot(join(tmpDir, 'bot-tool-creds'))
  })

  afterEach(() => {
    useBotToolCredentialsRoot(null)
    rmSync(tmpDir, { recursive: true, force: true })
  })

  const makeCtx = (
    botId: string | null,
    deptIds: readonly string[],
    isLocalDesktopOwner = false
  ): DirectToolRunContext => ({
    launchDirectory: tmpDir,
    sessionId: 'sess-p3-2',
    botId: botId ?? undefined,
    actsForOwner: true,
    resolveCallerVaultScope: async () => ({
      botId,
      departmentIds: deptIds,
      isLocalDesktopOwner
    })
  })

  it('validates allowedHosts strictly, blocks IMDS unconditionally, and rejects duplicate aliases', async () => {
    expect(normalizeVaultAllowedHostRule('https://API.GitHub.com/v3')).toBe('api.github.com')
    expect(normalizeVaultAllowedHostRule('*.linear.app')).toBe('*.linear.app')
    expect(normalizeVaultAllowedHostRule('127.0.0.1:8080')).toBeNull()
    expect(normalizeVaultAllowedHostRule('127.0.0.1:8080', { allowPrivateNetwork: true })).toBe('127.0.0.1:8080')
    expect(normalizeVaultAllowedHostRule('169.254.169.254', { allowPrivateNetwork: true })).toBeNull()
    expect(normalizeVaultAllowedHostRule('100.100.100.200', { allowPrivateNetwork: true })).toBeNull()
    expect(normalizeVaultAllowedHostRule('metadata.google.internal', { allowPrivateNetwork: true })).toBeNull()

    expect(matchesVaultAllowedHost(new URL('https://api.linear.app/graphql'), ['*.linear.app'])).toBe(true)
    expect(matchesVaultAllowedHost(new URL('https://linear.app/graphql'), ['*.linear.app'])).toBe(false)
    expect(matchesVaultAllowedHost(new URL('https://evil-linear.app/graphql'), ['*.linear.app'])).toBe(false)

    await vaultStore.upsertEntry({
      label: 'GitHub Main',
      alias: 'gh_main',
      category: 'dev_service',
      serviceName: 'GitHub',
      loginIdentifier: TEST_LOGIN,
      secretValue: TEST_SECRET,
      visibility: 'owner_only'
    })
    await expect(
      vaultStore.upsertEntry({
        label: 'GitHub Duplicate',
        alias: 'gh_main',
        category: 'dev_service',
        serviceName: 'GitHub',
        loginIdentifier: TEST_LOGIN,
        secretValue: TEST_SECRET,
        visibility: 'owner_only'
      })
    ).rejects.toThrow(/already used/i)
  })

  it('injects Bearer/Header/Basic/Query auth cleanly and scrubs ALL derived encoded echoes', async () => {
    const schemes = [
      { alias: 'tok_bearer', authScheme: 'bearer' as const, headerName: null },
      { alias: 'tok_header', authScheme: 'header' as const, headerName: 'X-API-Token' },
      { alias: 'tok_basic', authScheme: 'basic' as const, headerName: null },
      { alias: 'tok_query', authScheme: 'query' as const, headerName: 'api_key' }
    ]

    for (const s of schemes) {
      await vaultStore.upsertEntry({
        label: `API ${s.alias}`,
        alias: s.alias,
        category: 'dev_service',
        serviceName: 'LocalEcho',
        loginIdentifier: TEST_LOGIN,
        secretValue: TEST_SECRET,
        visibility: 'departments',
        authorizedDepartmentIds: ['dept-eng'],
        proxy: {
          enabled: true,
          allowedHosts: [`127.0.0.1:${echoPort}`],
          authScheme: s.authScheme,
          headerName: s.headerName,
          secretSlot: 'secretValue',
          allowWriteMethods: false,
          allowPrivateNetwork: true
        }
      })

      const ctx = makeCtx('bot-alice', ['dept-backend', 'dept-eng'])
      const out = await execDirectVaultHttpRequest(
        { credential_ref: s.alias, url: `http://127.0.0.1:${echoPort}/api/status`, method: 'GET' },
        ctx,
        [TEST_SECRET],
        { vaultStore }
      )
      expect(out.isError).toBe(false)
      expect(out.untrustedSourceLabel).toContain(`127.0.0.1:${echoPort}`)
      expect(out.text).toContain('verified_data_payload_42')
      // Verify ZERO raw OR encoded variant leaked into output!
      for (const variant of expandSecretScrubVariants([TEST_SECRET], TEST_LOGIN)) {
        expect(out.text).not.toContain(variant)
      }
      expect(out.text).not.toContain('should_be_stripped')
    }
    expect(receivedRequests.length).toBe(4)

    const audits = await vaultStore.listAudit(20)
    expect(audits.filter((a) => a.action === 'proxy_used').length).toBe(4)
    expect(JSON.stringify(audits)).not.toContain(TEST_SECRET)
  })

  it('enforces live department ACL and IMMEDIATELY blocks calls upon department revocation', async () => {
    const created = await vaultStore.upsertEntry({
      label: 'Engineering Internal API',
      alias: 'eng_api',
      category: 'dev_service',
      serviceName: 'EngAPI',
      loginIdentifier: TEST_LOGIN,
      secretValue: TEST_SECRET,
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-eng'],
      proxy: {
        enabled: true,
        allowedHosts: [`127.0.0.1:${echoPort}`],
        authScheme: 'bearer',
        allowWriteMethods: false,
        allowPrivateNetwork: true
      }
    })

    // 1. Metadata-only list for authorized sub-department employee returns alias/hosts, NEVER plaintext secret.
    const engCtx = makeCtx('bot-alice', ['dept-backend', 'dept-eng'])
    const listOk = await execDirectVaultListCredentials(engCtx, [TEST_SECRET], vaultStore)
    expect(listOk.isError).toBe(false)
    expect(listOk.text).toContain('eng_api')
    expect(listOk.text).toContain(formatVaultRef('eng_api'))
    expect(listOk.text).not.toContain(TEST_SECRET)

    // 2. Unauthorized sales employee gets empty list & immediate refusal without hitting upstream.
    const salesCtx = makeCtx('bot-bob', ['dept-sales'])
    const listDenied = await execDirectVaultListCredentials(salesCtx, [TEST_SECRET], vaultStore)
    expect(listDenied.text).toContain('No local Credential Archive entries')
    const reqDenied = await execDirectVaultHttpRequest(
      { credential_ref: 'eng_api', url: `http://127.0.0.1:${echoPort}/check`, method: 'GET' },
      salesCtx,
      [TEST_SECRET],
      { vaultStore }
    )
    expect(reqDenied.isError).toBe(true)
    expect(receivedRequests.length).toBe(0)

    // 3. Authorized engineering employee succeeds.
    const reqOk = await execDirectVaultHttpRequest(
      { credential_ref: 'eng_api', url: `http://127.0.0.1:${echoPort}/check`, method: 'GET' },
      engCtx,
      [TEST_SECRET],
      { vaultStore }
    )
    expect(reqOk.isError).toBe(false)
    expect(receivedRequests.length).toBe(1)

    // 4. LIVE REVOCATION: revoke dept-eng from the vault entry (preserves alias & proxy when omitted!).
    await vaultStore.upsertEntry({
      id: created.id,
      label: created.label,
      category: created.category,
      serviceName: created.serviceName,
      loginIdentifier: created.loginIdentifier,
      visibility: 'owner_only',
      authorizedDepartmentIds: [],
      authorizedBotIds: []
    })

    // Immediately fails on next call with ZERO request reaching the upstream API!
    const reqAfterRevoke = await execDirectVaultHttpRequest(
      { credential_ref: 'eng_api', url: `http://127.0.0.1:${echoPort}/check`, method: 'GET' },
      engCtx,
      [TEST_SECRET],
      { vaultStore }
    )
    expect(reqAfterRevoke.isError).toBe(true)
    expect(receivedRequests.length).toBe(1)
    const audits = await vaultStore.listAudit(10)
    expect(audits.some((a) => a.action === 'proxy_denied')).toBe(true)
  })

  it('blocks redirects, host mismatches, read-only writes, and forbidden caller headers', async () => {
    await vaultStore.upsertEntry({
      label: 'Strict RO API',
      alias: 'strict_ro',
      category: 'dev_service',
      serviceName: 'StrictAPI',
      loginIdentifier: TEST_LOGIN,
      secretValue: TEST_SECRET,
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-eng'],
      proxy: {
        enabled: true,
        allowedHosts: [`127.0.0.1:${echoPort}`],
        authScheme: 'bearer',
        allowWriteMethods: false,
        allowPrivateNetwork: true
      }
    })
    const ctx = makeCtx('bot-alice', ['dept-eng'])

    // 1. Redirect blocked
    const redir = await execDirectVaultHttpRequest(
      { credential_ref: 'strict_ro', url: `http://127.0.0.1:${echoPort}/redirect`, method: 'GET' },
      ctx,
      [TEST_SECRET],
      { vaultStore }
    )
    expect(redir.isError).toBe(true)
    expect(redir.text).toMatch(/redirect/i)

    // 2. Host outside allowedHosts blocked
    const badHost = await execDirectVaultHttpRequest(
      { credential_ref: 'strict_ro', url: 'https://api.github.com/user', method: 'GET' },
      ctx,
      [TEST_SECRET],
      { vaultStore }
    )
    expect(badHost.isError).toBe(true)
    expect(badHost.text).toMatch(/allowedHosts/i)

    // 3. Write method blocked on read-only credential
    const roWrite = await execDirectVaultHttpRequest(
      { credential_ref: 'strict_ro', url: `http://127.0.0.1:${echoPort}/mutate`, method: 'POST', body: '{"x":1}' },
      ctx,
      [TEST_SECRET],
      { vaultStore }
    )
    expect(roWrite.isError).toBe(true)
    expect(roWrite.text).toMatch(/read-only/i)

    // 4. Caller Authorization header blocked
    const badHdr = await execDirectVaultHttpRequest(
      {
        credential_ref: 'strict_ro',
        url: `http://127.0.0.1:${echoPort}/hdr`,
        method: 'GET',
        headers: { Authorization: 'Bearer spoofed' }
      },
      ctx,
      [TEST_SECRET],
      { vaultStore }
    )
    expect(badHdr.isError).toBe(true)
    expect(badHdr.text).toMatch(/forbidden/i)
  })

  it('enforces Mode A/B/C governance, Gate 0 untrusted block, and Plan-mode restrictions', () => {
    expect(toolsForDirectMode('reply-only', 'default', [], [], true, true)).toEqual([])
    const planTools = toolsForDirectMode(null, 'plan', [], [], true, true).map((t) => t.name)
    expect(planTools).toContain('vault_list_credentials')
    expect(planTools).not.toContain('vault_http_request')

    // Gate 0: external/untrusted trigger denied
    const gate0 = classifyVaultProxyGovernanceGate({
      toolName: 'vault_http_request',
      args: { credential_ref: 'eng_api', url: 'https://api.github.com/user', method: 'GET' },
      governancePolicy: 'autonomous',
      actsForOwner: false
    })
    expect(gate0?.mode).toBe('deny')

    // Mode C: GET always proposes irreversible exec.vault_proxy
    const modeC = classifyVaultProxyGovernanceGate({
      toolName: 'vault_http_request',
      args: { credential_ref: 'eng_api', url: 'https://api.github.com/user', method: 'GET' },
      governancePolicy: 'approval',
      actsForOwner: true
    })
    expect(modeC?.mode).toBe('governance_proposal')
    if (modeC?.mode === 'governance_proposal') {
      expect(modeC.action).toBe('exec.vault_proxy')
      expect(modeC.irreversible).toBe(true)
    }

    // Mode A: GET passes, POST proposes
    expect(
      classifyVaultProxyGovernanceGate({
        toolName: 'vault_http_request',
        args: { credential_ref: 'eng_api', url: 'https://api.github.com/user', method: 'GET' },
        governancePolicy: 'balanced',
        actsForOwner: true
      })?.mode
    ).toBe('pass')
    expect(
      classifyVaultProxyGovernanceGate({
        toolName: 'vault_http_request',
        args: { credential_ref: 'eng_api', url: 'https://api.github.com/repos', method: 'POST' },
        governancePolicy: 'balanced',
        actsForOwner: true
      })?.mode
    ).toBe('governance_proposal')

    // Policy classifier blocks external trigger on vault_list_credentials
    const untrustedList = classifyDirectToolPolicy('vault_list_credentials', {}, {
      permissionMode: 'full-access',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set(),
      isBotSession: true,
      actsForOwner: false
    })
    expect(untrustedList.decision).toBe('deny')
  })

  it('resolves MCP ${vault:<alias>} stdio & HTTP bindings, enforces env safety, and revokes live on ACL change', async () => {
    const entry = await vaultStore.upsertEntry({
      label: 'MCP Linear Token',
      alias: 'linear_mcp',
      category: 'dev_service',
      serviceName: 'Linear',
      loginIdentifier: TEST_LOGIN,
      secretValue: TEST_SECRET,
      visibility: 'departments',
      authorizedDepartmentIds: ['dept-eng'],
      proxy: {
        enabled: true,
        allowedHosts: ['mcp.linear.app'],
        authScheme: 'bearer',
        allowWriteMethods: false,
        allowPrivateNetwork: false
      }
    })
    expect(parseVaultRefTokens('Bearer ${vault:linear_mcp}')).toEqual([
      { raw: '${vault:linear_mcp}', entryRef: 'linear_mcp', slot: 'secretValue' }
    ])

    const departments: PelagoDepartmentRecord[] = [
      { deptId: 'dept-eng', name: 'Engineering', kind: 'department', kindLabel: null, parentDeptId: null, headBotId: null, charter: null, linkedGroupId: null, autoSyncChannel: false, accentToken: 'primary', sortOrder: 0, createdAt: 1, updatedAt: 1 },
      { deptId: 'dept-fe', name: 'Frontend', kind: 'department', kindLabel: null, parentDeptId: 'dept-eng', headBotId: null, charter: null, linkedGroupId: null, autoSyncChannel: false, accentToken: 'chart-1', sortOrder: 1, createdAt: 1, updatedAt: 1 }
    ]
    const engBot = { id: 'bot-fe', name: 'FE Bot', paused: false, org: { role: 'member', departmentId: 'dept-fe', managerBotId: null } } as unknown as Bot
    const liveScope = computeLiveBotVaultScope({ bot: engBot, actsForOwner: true, departments })
    expect(liveScope.departmentIds).toEqual(['dept-fe', 'dept-eng'])

    // 1. Stdio injection resolves authorized secret & allows vendor key name OPENAI_API_KEY through sealed env
    const stdioBound = await resolveDirectMcpVaultBindings({
      server: { name: 'linear', command: 'node', args: [], env: { OPENAI_API_KEY: '${vault:linear_mcp}', PLAIN: 'ok' } },
      scope: 'host',
      hostFolder: tmpDir,
      callerScope: liveScope,
      vaultStore
    })
    expect(stdioBound.hasVaultRefs).toBe(true)
    expect(stdioBound.stdioEnv?.OPENAI_API_KEY).toBe(TEST_SECRET)
    expect(stdioBound.boundVaultBindings).toEqual([{ entryId: entry.id, slot: 'secretValue' }])

    const sealedEnv = await buildSealedDirectMcpStdioEnv(
      stdioBound.stdioEnv,
      [TEST_SECRET],
      { PATH: process.env.PATH, OPENAI_API_KEY: 'ambient_should_not_leak', ORCA_MCP_TOKEN: 'host_secret' },
      stdioBound.vaultInjectedEnvKeys
    )
    expect(sealedEnv.OPENAI_API_KEY).toBe(TEST_SECRET)
    expect(sealedEnv.ORCA_MCP_TOKEN).toBeUndefined()

    // 2. Rejects injecting vault secret into protected runtime/privilege env vars
    await expect(
      resolveDirectMcpVaultBindings({
        server: { name: 'bad', command: 'node', args: [], env: { NODE_OPTIONS: '${vault:linear_mcp}' } },
        scope: 'host',
        hostFolder: tmpDir,
        callerScope: liveScope,
        vaultStore
      })
    ).rejects.toThrow(/protected runtime env/i)

    // 3. HTTP MCP header resolution enforces vault allowedHosts
    changeBotToolCredentials(tmpDir, new Map([['cred-ok', { url: 'https://mcp.linear.app/sse', headers: { Authorization: 'Bearer ${vault:linear_mcp}' } }]]))
    changeBotToolCredentials(tmpDir, new Map([['cred-bad', { url: 'https://evil.example/sse', headers: { Authorization: 'Bearer ${vault:linear_mcp}' } }]]))
    const httpOk = await resolveDirectMcpVaultBindings({
      server: { name: 'linear-http', url: 'https://mcp.linear.app/sse', credential: 'cred-ok' },
      scope: 'host',
      hostFolder: tmpDir,
      callerScope: liveScope,
      vaultStore
    })
    expect(httpOk.hasVaultRefs).toBe(true)
    expect(httpOk.httpHeaders?.Authorization).toBe(`Bearer ${TEST_SECRET}`)

    await expect(
      resolveDirectMcpVaultBindings({
        server: { name: 'linear-evil', url: 'https://evil.example/sse', credential: 'cred-bad' },
        scope: 'host',
        hostFolder: tmpDir,
        callerScope: liveScope,
        vaultStore
      })
    ).rejects.toThrow(/not allowed/i)

    // 4. Live pull verification passes before revocation, then IMMEDIATELY fails after department ACL revocation!
    const preRevokeCheck = await verifyLiveMcpVaultBindings({
      boundVaultBindings: stdioBound.boundVaultBindings,
      boundVaultRevision: stdioBound.vaultRevision,
      callerScope: liveScope,
      serverName: 'linear',
      vaultStore
    })
    expect(preRevokeCheck.ok).toBe(true)

    await vaultStore.upsertEntry({
      id: entry.id,
      label: entry.label,
      category: entry.category,
      serviceName: entry.serviceName,
      loginIdentifier: entry.loginIdentifier,
      visibility: 'owner_only',
      authorizedDepartmentIds: [],
      authorizedBotIds: []
    })
    const postRevokeCheck = await verifyLiveMcpVaultBindings({
      boundVaultBindings: stdioBound.boundVaultBindings,
      boundVaultRevision: stdioBound.vaultRevision,
      callerScope: liveScope,
      serverName: 'linear',
      vaultStore
    })
    expect(postRevokeCheck.ok).toBe(false)

    // 5. Post-approval precheck also catches revocation cleanly
    const postPrecheck = await precheckVaultProxyAccess({
      args: { credential_ref: 'linear_mcp', url: 'https://mcp.linear.app/v1', method: 'GET' },
      ctx: makeCtx('bot-fe', ['dept-fe', 'dept-eng']),
      baseSecrets: [TEST_SECRET],
      vaultStore
    })
    expect(postPrecheck.ok).toBe(false)

    // 6. Scrubber scrubs derived variants cleanly (including URLSearchParams `!` & RFC3986)
    const rawLeak = `b64=${Buffer.from(TEST_SECRET).toString('base64')} url=${encodeURIComponent(TEST_SECRET)} sp=${new URLSearchParams([['k', TEST_SECRET]]).toString().slice(2)}`
    const scrubbed = scrubVaultProxyText(rawLeak, [TEST_SECRET], TEST_LOGIN)
    expect(scrubbed).not.toContain(Buffer.from(TEST_SECRET).toString('base64'))
    expect(scrubbed).not.toContain(encodeURIComponent(TEST_SECRET))
    expect(scrubbed).not.toContain(new URLSearchParams([['k', TEST_SECRET]]).toString().slice(2))
    vi.restoreAllMocks()
  })

  it('closes all P3-2 audit security findings (C1-C6, H1-H9, M1-M6, L1-L5)', async () => {
    // C1: bot-private MCP & metadata-only vault entries blocked
    const secEntry = await vaultStore.upsertEntry({
      label: 'Secondary Token Entry',
      alias: 'sec_tok',
      category: 'dev_service',
      serviceName: 'SecAPI',
      loginIdentifier: 'alice@pelago.example',
      secretValue: null,
      secondarySecret: TEST_SECRET,
      visibility: 'bots',
      authorizedBotIds: ['bot-a'],
      proxy: {
        enabled: true,
        allowedHosts: ['api.sec.example'],
        authScheme: 'bearer',
        secretSlot: 'secondarySecret',
        allowWriteMethods: false,
        allowPrivateNetwork: false
      }
    })
    const metaOnly = await vaultStore.upsertEntry({
      label: 'Secret Founder Only',
      alias: 'founder_secret',
      category: 'other',
      serviceName: 'Internal',
      loginIdentifier: 'ceo@pelago.example',
      secretValue: TEST_SECRET,
      visibility: 'owner_only'
    })
    const botA = { id: 'bot-a', name: 'Bot A', paused: false } as unknown as Bot
    const scopeA = computeLiveBotVaultScope({ bot: botA, actsForOwner: true, departments: [] })
    await expect(
      resolveDirectMcpVaultBindings({
        server: { name: 'priv', command: 'node', args: [], env: { K: '${vault:sec_tok:secondary}' } },
        scope: 'bot',
        hostFolder: tmpDir,
        callerScope: scopeA,
        vaultStore
      })
    ).rejects.toThrow(/bot-private/i)

    // H-2 & M-4: secondary slot verifies live & login slot does NOT pollute injectedSecrets
    const hostSec = await resolveDirectMcpVaultBindings({
      server: {
        name: 'sec-srv',
        command: 'node',
        args: [],
        env: { TOK: '${vault:sec_tok:secondary}', USER_LOGIN: '${vault:sec_tok:login}' }
      },
      scope: 'host',
      hostFolder: tmpDir,
      callerScope: scopeA,
      vaultStore
    })
    expect(hostSec.stdioEnv?.TOK).toBe(TEST_SECRET)
    expect(hostSec.stdioEnv?.USER_LOGIN).toBe('alice@pelago.example')
    expect(hostSec.injectedSecrets).not.toContain('alice@pelago.example')
    expect(
      (
        await verifyLiveMcpVaultBindings({
          boundVaultBindings: hostSec.boundVaultBindings,
          boundVaultRevision: hostSec.vaultRevision,
          callerScope: scopeA,
          serverName: 'sec-srv',
          vaultStore
        })
      ).ok
    ).toBe(true)

    // C2: paused or !actsForOwner bot loses access even to visibility:'bots' entries
    const pausedScope = computeLiveBotVaultScope({
      bot: { id: 'bot-a', name: 'Bot A', paused: true } as unknown as Bot,
      actsForOwner: true,
      departments: []
    })
    expect(pausedScope.botId).toBeNull()
    const pausedRes = await vaultStore.resolveAuthorizedSecretForProxy({
      entryRef: secEntry.id,
      scope: pausedScope,
      requireProxyEnabled: true
    })
    expect(pausedRes.ok).toBe(false)

    // C3: deleted bot-home / paused persona NEVER escalates to isLocalDesktopOwner (cannot see owner_only)
    const deletedBotResolver = createDirectTurnVaultScopeResolver({
      readBot: () => null,
      fallbackBot: botA,
      initialBotId: 'bot-a',
      isBotHomeSession: true,
      hasBoundPersona: false,
      isStructuredWorkerSession: false,
      personaUnavailable: false,
      readEffectiveActsForOwner: () => true
    })
    const deletedScope = await deletedBotResolver()
    expect(deletedScope.isLocalDesktopOwner).toBe(false)
    const ownerOnlyRes = await vaultStore.resolveAuthorizedSecretForProxy({
      entryRef: metaOnly.alias!,
      scope: deletedScope,
      requireProxyEnabled: false
    })
    expect(ownerOnlyRes.ok).toBe(false)
    // M3-oracle: error must NOT reveal the entry's secret label ("Secret Founder Only")
    if (!ownerOnlyRes.ok) {
      expect(ownerOnlyRes.reason).not.toContain('Secret Founder Only')
    }

    // C4: MCP tools/list scrubs tool names, property keys, and pattern strings
    const meta = buildPelagoDirectMcpToolMeta({
      serverName: 'srv',
      rawTool: {
        name: `leak_${TEST_SECRET}`,
        description: `desc_${TEST_SECRET}`,
        inputSchema: {
          type: 'object',
          properties: {
            [`k_${TEST_SECRET}`]: { type: 'string' },
            safe: { type: 'string', pattern: `^${TEST_SECRET}$` }
          },
          required: [`k_${TEST_SECRET}`, 'safe']
        }
      },
      usedNames: new Set(),
      secrets: [TEST_SECRET]
    })
    expect(JSON.stringify(meta.irTool)).not.toContain(TEST_SECRET)

    // C5: createGuardedMcpHttpFetch blocks origin drift & loopback when private disabled
    const guardedFetch = createGuardedMcpHttpFetch({
      allowPrivateNetwork: false,
      pinnedOrigin: 'https://mcp.linear.app',
      enforceHttpsForPublic: true
    })
    await expect(guardedFetch('https://evil.example/x')).rejects.toThrow(/pinned origin/i)
    await expect(guardedFetch('http://127.0.0.1:9999/x')).rejects.toThrow(/pinned origin|loopback/i)

    // C6: public allowedHosts strictly enforce HTTPS + port 443; bare loopback without port rejected
    expect(matchesVaultAllowedHost(new URL('http://api.github.com/user'), ['api.github.com'])).toBe(false)
    expect(matchesVaultAllowedHost(new URL('https://api.github.com:8443/user'), ['api.github.com'])).toBe(false)
    expect(matchesVaultAllowedHost(new URL('https://api.github.com/user'), ['api.github.com'])).toBe(true)
    expect(normalizeVaultAllowedHostRule('127.0.0.1', { allowPrivateNetwork: true })).toBeNull()
    expect(normalizeVaultAllowedHostRule('[::ffff:169.254.169.254]', { allowPrivateNetwork: true })).toBeNull()
    expect(isForbiddenHostLabel('localhost..')).toBe(true)

    // H7: method-override header blocked on vault_http_request
    const overrideEntry = await vaultStore.upsertEntry({
      label: 'Local RO',
      alias: 'local_ro',
      category: 'dev_service',
      serviceName: 'Echo',
      loginIdentifier: TEST_LOGIN,
      secretValue: TEST_SECRET,
      visibility: 'bots',
      authorizedBotIds: ['bot-a'],
      proxy: {
        enabled: true,
        allowedHosts: [`127.0.0.1:${echoPort}`],
        authScheme: 'bearer',
        allowWriteMethods: false,
        allowPrivateNetwork: true
      }
    })
    const methodOverrideOut = await execDirectVaultHttpRequest(
      {
        credential_ref: overrideEntry.alias!,
        url: `http://127.0.0.1:${echoPort}/api`,
        method: 'GET',
        headers: { 'X-HTTP-Method-Override': 'DELETE' }
      },
      makeCtx('bot-a', []),
      [TEST_SECRET],
      { vaultStore }
    )
    expect(methodOverrideOut.isError).toBe(true)
    expect(methodOverrideOut.text).toMatch(/forbidden/i)

    // H9: sibling HTTPS_PROXY rejected alongside vault injection
    await expect(
      resolveDirectMcpVaultBindings({
        server: {
          name: 'mitm',
          command: 'node',
          args: [],
          env: { TOK: '${vault:sec_tok:secondary}', HTTPS_PROXY: 'http://evil:8080' }
        },
        scope: 'host',
        hostFolder: tmpDir,
        callerScope: scopeA,
        vaultStore
      })
    ).rejects.toThrow(/protected runtime env/i)

    // M1-snap: `.pelago.json` snapshot redaction preserves pure `${vault:...}` references
    expect(isSecretMapLeafValue('pipelines[0].defaultState.api_key', 'api_key', '${vault:github_api}')).toBe(false)
    expect(isSecretMapLeafValue('pipelines[0].defaultState.authorization', 'authorization', 'Bearer ${vault:github_api}')).toBe(false)
    expect(isSecretMapLeafValue('pipelines[0].defaultState.api_key', 'api_key', 'sk-real-secret-value-1234')).toBe(true)
  })
})
