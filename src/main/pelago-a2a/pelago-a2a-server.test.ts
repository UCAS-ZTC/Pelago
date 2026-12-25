// Adversarial security tests for R1-44: local A2A Server Host & cross-site Origin DNS-rebinding protection.
import { request as httpRequest } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { PelagoA2aServerConfig } from '../../shared/pelago-a2a/pelago-a2a-contract'
import { createPelagoA2aConfigStore } from './pelago-a2a-config-store'
import { detectActiveLanIpv4 } from './pelago-a2a-network'
import { PelagoA2aHttpServer } from './pelago-a2a-server'
import type { PelagoA2aSecretVault } from './pelago-a2a-vault'

const closers: (() => Promise<void>)[] = []
const tempDirs: string[] = []

afterEach(async () => {
  while (closers.length > 0) {
    await closers.pop()?.()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeVault(tokens: Record<string, string>): PelagoA2aSecretVault {
  return {
    getServerToken: async (id) => tokens[id] ?? null,
    setServerToken: async () => undefined,
    deleteServerToken: async () => undefined,
    getPeerToken: async () => null,
    setPeerToken: async () => undefined,
    deletePeerToken: async () => undefined,
    listAllSecrets: async () => Object.values(tokens),
    protection: async () => 'sealed'
  }
}

function sendRawGet(
  port: number,
  path: string,
  headers: Record<string, string>
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8')
        })
      )
    })
    req.on('error', reject)
    req.end()
  })
}

describe('R1-44 Local A2A HTTP Server Host & cross-site Origin DNS-rebinding guards', () => {
  it('blocks DNS-rebinding Host headers (421) and cross-site unauthenticated Origin/Sec-Fetch-Site (403) while allowing valid local and publicBaseUrl requests', async () => {
    const rawToken = 'plg_a2a_0123456789abcdef0123456789abcdef'
    let currentCfg: PelagoA2aServerConfig = {
      enabled: true,
      bindHost: '127.0.0.1',
      port: 0,
      publicBaseUrl: null,
      publicCard: true,
      companyName: 'Local Co',
      companyDescription: 'Local A2A',
      exposedPipelineIds: [],
      tokens: [
        {
          tokenId: 'tok-1',
          label: 'Partner',
          tokenTail: '••••ef',
          allowedSkillIds: [],
          maxRequestsPerHour: 60,
          maxCostUsdPerRun: 1,
          enabled: true,
          createdAt: 1,
          lastUsedAt: null
        }
      ]
    }
    const server = new PelagoA2aHttpServer({
      getConfig: async () => currentCfg,
      listDefinitions: async () => [],
      startExternalPipelineRun: async () => { throw new Error('unused') },
      waitForRun: async () => null,
      getRun: async () => null,
      cancelRun: async () => null,
      getArtifacts: async () => [],
      collectSecrets: async () => [],
      vault: makeVault({ 'tok-1': rawToken }),
      appVersion: '0.1.31'
    })
    closers.push(() => server.stop())
    await server.applyConfig(currentCfg)
    const port = server.getStatus().listeningPort!

    // 1) DNS-rebinding Host header on 127.0.0.1 MUST be rejected with 421!
    const rebindHost = await sendRawGet(port, '/.well-known/agent-card.json', {
      host: `rebind.attacker.example:${port}`
    })
    expect(rebindHost.status).toBe(421)

    const rebindAgentAlias = await sendRawGet(port, '/.well-known/agent.json', {
      host: `rebind.attacker.example:${port}`
    })
    expect(rebindAgentAlias.status).toBe(421)

    // 2) Cross-site Origin OR Sec-Fetch-Site: cross-site WITHOUT Bearer token MUST be rejected with 403!
    const crossOrigin = await sendRawGet(port, '/.well-known/agent-card.json', {
      host: `127.0.0.1:${port}`,
      origin: 'https://evil.attacker.example'
    })
    expect(crossOrigin.status).toBe(403)
    expect(crossOrigin.headers['access-control-allow-origin']).toBeUndefined()
    expect(crossOrigin.headers.vary).toBe('Origin')

    const crossFetchSite = await sendRawGet(port, '/.well-known/agent-card.json', {
      host: `127.0.0.1:${port}`,
      'sec-fetch-site': 'cross-site'
    })
    expect(crossFetchSite.status).toBe(403)

    // 3) Valid local Host (127.0.0.1:<port> & localhost:<port>) returns 200 with Vary: Origin & no permissive CORS!
    const okLocal = await sendRawGet(port, '/.well-known/agent-card.json', {
      host: `127.0.0.1:${port}`
    })
    expect(okLocal.status).toBe(200)
    expect(okLocal.headers.vary).toBe('Origin')
    expect(okLocal.headers['access-control-allow-origin']).toBeUndefined()

    const okLocalhost = await sendRawGet(port, '/.well-known/agent-card.json', {
      host: `localhost:${port}`,
      origin: `http://localhost:${port}`
    })
    expect(okLocalhost.status).toBe(200)

    // 4) Authenticated Bearer request succeeds even with cross-site Origin.
    const okBearer = await sendRawGet(port, '/.well-known/agent-card.json', {
      host: `127.0.0.1:${port}`,
      origin: 'https://partner.example.com',
      authorization: `Bearer ${rawToken}`
    })
    expect(okBearer.status).toBe(200)

    // 5) Configured publicBaseUrl allows its exact reverse-proxied Host while still rejecting other external Hosts!
    currentCfg = { ...currentCfg, publicBaseUrl: 'https://a2a.mycompany.example' }
    const okPublicHost = await sendRawGet(port, '/.well-known/agent-card.json', {
      host: 'a2a.mycompany.example',
      origin: 'https://a2a.mycompany.example'
    })
    expect(okPublicHost.status).toBe(200)

    const stillBlockedOtherHost = await sendRawGet(port, '/.well-known/agent-card.json', {
      host: 'other.attacker.example'
    })
    expect(stillBlockedOtherHost.status).toBe(421)
  })

  it('enforces strict Host allowlist (421) even in 0.0.0.0 LAN mode on both Agent Card and authenticated /a2a POST, and never reflects unvalidated Host (R2-24)', async () => {
    const rawToken = 'plg_a2a_lanhosttest0123456789abcdef0123'
    const cfg: PelagoA2aServerConfig & { allowedHosts?: string[] } = {
      enabled: true,
      bindHost: '0.0.0.0',
      port: 0,
      publicBaseUrl: null,
      publicCard: true,
      companyName: 'LAN Co',
      companyDescription: 'LAN A2A',
      exposedPipelineIds: [],
      allowedHosts: ['lan-proxy.internal:8443'],
      tokens: [
        {
          tokenId: 'tok-lan',
          label: 'LAN Partner',
          tokenTail: '••••23',
          allowedSkillIds: ['*'],
          maxRequestsPerHour: 60,
          maxCostUsdPerRun: 1,
          enabled: true,
          createdAt: 1,
          lastUsedAt: null
        }
      ]
    }
    const server = new PelagoA2aHttpServer({
      getConfig: async () => cfg,
      listDefinitions: async () => [],
      startExternalPipelineRun: async () => { throw new Error('unused') },
      waitForRun: async () => null,
      getRun: async () => null,
      cancelRun: async () => null,
      getArtifacts: async () => [],
      collectSecrets: async () => [],
      vault: makeVault({ 'tok-lan': rawToken }),
      appVersion: '0.1.31'
    })
    closers.push(() => server.stop())
    await server.applyConfig(cfg)
    const port = server.getStatus().listeningPort!

    // 1. Unallowed Host header on /.well-known/agent-card.json returns 421 (never reflects attacker Host).
    const badCard = await sendRawGet(port, '/.well-known/agent-card.json', {
      host: `attacker.example:${port}`
    })
    expect(badCard.status).toBe(421)
    expect(badCard.body).not.toContain('attacker.example')

    // 2. Unallowed Host header on POST /a2a even WITH valid Bearer token returns 421.
    const badPost = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path: '/a2a',
          method: 'POST',
          headers: {
            host: `attacker.example:${port}`,
            authorization: `Bearer ${rawToken}`,
            'content-type': 'application/json'
          }
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () =>
            resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') })
          )
        }
      )
      req.on('error', reject)
      req.end(JSON.stringify({ jsonrpc: '2.0', id: '1', method: 'tasks/get', params: { id: 'x' } }))
    })
    expect(badPost.status).toBe(421)

    // 3. Valid loopback & active LAN IP + exact bound port return 200 with card.url matching validated host.
    const okLoopback = await sendRawGet(port, '/.well-known/agent-card.json', {
      host: `127.0.0.1:${port}`
    })
    expect(okLoopback.status).toBe(200)
    expect((JSON.parse(okLoopback.body) as { url: string }).url).toBe(`http://127.0.0.1:${port}/a2a`)

    const activeLanIp = detectActiveLanIpv4()
    if (activeLanIp) {
      const okLan = await sendRawGet(port, '/.well-known/agent-card.json', {
        host: `${activeLanIp}:${port}`
      })
      expect(okLan.status).toBe(200)
      expect((JSON.parse(okLan.body) as { url: string }).url).toBe(`http://${activeLanIp}:${port}/a2a`)
    }

    // 4. Explicitly configured allowedHosts entry succeeds & persists cleanly via config store.
    const okAllowedHost = await sendRawGet(port, '/.well-known/agent-card.json', {
      host: 'lan-proxy.internal:8443'
    })
    expect(okAllowedHost.status).toBe(200)
    expect((JSON.parse(okAllowedHost.body) as { url: string }).url).toBe('http://lan-proxy.internal:8443/a2a')

    const dir = mkdtempSync(join(tmpdir(), 'pelago-a2a-cfg-'))
    tempDirs.push(dir)
    const store = createPelagoA2aConfigStore(join(dir, 'a2a.json'))
    await store.write({ version: 1, server: cfg, peers: [] })
    const reloaded = (await store.read()) as { server: { allowedHosts?: string[] } }
    expect(reloaded.server.allowedHosts).toEqual(['lan-proxy.internal:8443'])
  })
})
