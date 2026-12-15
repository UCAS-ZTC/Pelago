// Verifies built-in HTTP_PROXY / HTTPS_PROXY / NO_PROXY env-proxy support in createGuardedUpstreamFetch & 'cheapest' pricing fallback.
import { createServer, type Server } from 'node:http'
import { createConnection } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import { resolveEnvProxyUrl, sendEnvProxyRequest } from './model-fabric-env-proxy'
import { createGuardedUpstreamFetch } from './model-fabric-pinned-fetch'
import { estimateTargetEffectiveCostPer1M } from './model-fabric-route-group-selector'

const savedProxyEnv: Record<string, string | undefined> = {}
const PROXY_KEYS = [
  'HTTP_PROXY',
  'http_proxy',
  'HTTPS_PROXY',
  'https_proxy',
  'ALL_PROXY',
  'all_proxy',
  'NO_PROXY',
  'no_proxy'
] as const

function stashProxyEnv(): void {
  for (const key of PROXY_KEYS) {
    savedProxyEnv[key] = process.env[key]
    delete process.env[key]
  }
}

function restoreProxyEnv(): void {
  for (const key of PROXY_KEYS) {
    const prev = savedProxyEnv[key]
    if (prev === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = prev
    }
  }
}

describe('createGuardedUpstreamFetch global env-proxy transport [一.9]', () => {
  let proxyServer: Server | null = null
  let targetServer: Server | null = null

  afterEach(() => {
    restoreProxyEnv()
    proxyServer?.closeAllConnections()
    proxyServer?.close()
    proxyServer = null
    targetServer?.closeAllConnections()
    targetServer?.close()
    targetServer = null
  })

  it('routes zero-arg createGuardedUpstreamFetch through HTTP_PROXY, respects NO_PROXY, and bypasses loopback', async () => {
    stashProxyEnv()
    let proxiedUrl: string | undefined
    let proxyAuth: string | undefined
    proxyServer = createServer((req, res) => {
      proxiedUrl = req.url
      proxyAuth = req.headers['proxy-authorization']
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ via: 'mock-http-proxy' }))
    })
    await new Promise<void>((resolve) => proxyServer!.listen(0, '127.0.0.1', resolve))
    const proxyPort = (proxyServer.address() as { port: number }).port

    targetServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ via: 'direct-loopback' }))
    })
    await new Promise<void>((resolve) => targetServer!.listen(0, '127.0.0.1', resolve))
    const targetPort = (targetServer.address() as { port: number }).port

    process.env.HTTP_PROXY = `http://proxyuser:proxypass@127.0.0.1:${proxyPort}`
    process.env.NO_PROXY = 'bypass.example'

    // NO_PROXY check
    expect(resolveEnvProxyUrl(new URL('http://bypass.example/v1'))).toBeNull()
    expect(resolveEnvProxyUrl(new URL('http://api.example/v1'))?.port).toBe(String(proxyPort))

    // Zero-arg guarded fetch (with injected public DNS resolver so the unit test never hits public DNS)
    const guarded = createGuardedUpstreamFetch({
      resolveDns: async () => ['93.184.216.34']
    })

    const proxiedRes = await guarded({
      url: 'http://api.example/v1/models',
      method: 'GET',
      headers: { accept: 'application/json' }
    })
    expect(proxiedRes.status).toBe(200)
    expect(await proxiedRes.json()).toEqual({ via: 'mock-http-proxy' })
    expect(proxiedUrl).toBe('http://api.example/v1/models')
    expect(proxyAuth).toMatch(/^Basic /)

    // Loopback target must NEVER use HTTP_PROXY
    proxiedUrl = undefined
    const loopbackRes = await guarded({
      url: `http://127.0.0.1:${targetPort}/health`,
      method: 'GET',
      headers: {}
    })
    expect(await loopbackRes.json()).toEqual({ via: 'direct-loopback' })
    expect(proxiedUrl).toBeUndefined()
  })

  it('blocks 3xx redirects and SSRF targets even when HTTP_PROXY is active', async () => {
    stashProxyEnv()
    proxyServer = createServer((_req, res) => {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' })
      res.end()
    })
    await new Promise<void>((resolve) => proxyServer!.listen(0, '127.0.0.1', resolve))
    const proxyPort = (proxyServer.address() as { port: number }).port
    process.env.HTTP_PROXY = `http://127.0.0.1:${proxyPort}`

    const guarded = createGuardedUpstreamFetch({
      resolveDns: async () => ['93.184.216.34']
    })

    // Redirect through proxy must be rejected
    await expect(
      guarded({
        url: 'http://api.example/redirect',
        method: 'GET',
        headers: {}
      })
    ).rejects.toThrow(/redirect/i)

    // Cloud IMDS SSRF must be blocked before hitting the proxy
    await expect(
      guarded({
        url: 'http://169.254.169.254/latest/meta-data/',
        method: 'GET',
        headers: {}
      })
    ).rejects.toThrow(/blocked/i)
  })

  it('issues HTTP CONNECT tunnel when routing HTTPS URLs via HTTPS_PROXY', async () => {
    stashProxyEnv()
    let seenConnectAuthority: string | undefined
    proxyServer = createServer((_req, res) => {
      res.writeHead(405)
      res.end()
    })
    proxyServer.on('connect', (req, clientSocket) => {
      seenConnectAuthority = req.url
      // Reject cleanly with 502 after verifying CONNECT request arrived
      clientSocket.write('HTTP/1.1 502 Bad Gateway\r\n\r\n')
      clientSocket.end()
    })
    await new Promise<void>((resolve) => proxyServer!.listen(0, '127.0.0.1', resolve))
    const proxyPort = (proxyServer.address() as { port: number }).port
    process.env.HTTPS_PROXY = `http://127.0.0.1:${proxyPort}`

    // Sanity check socket reachable before testing CONNECT path
    const probe = createConnection({ host: '127.0.0.1', port: proxyPort })
    await new Promise<void>((resolve) => probe.once('connect', () => { probe.end(); resolve() }))

    const guarded = createGuardedUpstreamFetch({
      resolveDns: async () => ['93.184.216.34']
    })

    await expect(
      guarded({
        url: 'https://api.openai.com/v1/models',
        method: 'GET',
        headers: {}
      })
    ).rejects.toThrow(/CONNECT.*502/i)
    expect(seenConnectAuthority).toBe('api.openai.com:443')
  })

  it('destroys the upstream proxy request cleanly when response.body is cancelled early', async () => {
    stashProxyEnv()
    let upstreamClosed = false
    let resolveClosed!: () => void
    const closedPromise = new Promise<void>((resolve) => {
      resolveClosed = resolve
    })
    proxyServer = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write('data: chunk-1\n\n')
      req.once('close', () => {
        upstreamClosed = true
        resolveClosed()
      })
    })
    await new Promise<void>((resolve) => proxyServer!.listen(0, '127.0.0.1', resolve))
    const proxyPort = (proxyServer.address() as { port: number }).port

    const response = await sendEnvProxyRequest(
      new URL('http://api.example/v1/stream'),
      new URL(`http://127.0.0.1:${proxyPort}`),
      { method: 'GET', headers: {} }
    )
    expect(response.status).toBe(200)
    await response.body?.cancel()

    await Promise.race([
      closedPromise,
      new Promise<void>((_resolve, reject) =>
        setTimeout(() => reject(new Error('Upstream proxy socket did not close on early body cancel')), 3000)
      )
    ])
    expect(upstreamClosed).toBe(true)
  })
})

describe('Route Group cheapest strategy built-in pricing fallback [一.10]', () => {
  const cloudProvider: ModelFabricProvider = {
    id: 'p-cloud',
    label: 'Cloud',
    presetId: 'openai',
    protocol: 'openai-chat',
    baseUrl: 'https://api.openai.com/v1',
    authHeaderMode: 'bearer',
    enabled: true,
    keys: [],
    models: [
      { id: 'gpt-4o-mini', enabled: true },
      { id: 'claude-opus-4', enabled: true },
      { id: 'my-unknown-model-v9', enabled: true }
    ],
    failover: { cooldownMs: 60_000, maxAttempts: 1 },
    createdAt: 1,
    updatedAt: 1
  }

  it('falls back to built-in model registry pricing when entry.pricing is unset and keeps unknown models at Infinity', () => {
    const miniCost = estimateTargetEffectiveCostPer1M(cloudProvider, 'gpt-4o-mini', false)
    const opusCost = estimateTargetEffectiveCostPer1M(cloudProvider, 'claude-opus-4', false)
    const unknownCost = estimateTargetEffectiveCostPer1M(cloudProvider, 'my-unknown-model-v9', false)

    expect(Number.isFinite(miniCost)).toBe(true)
    expect(Number.isFinite(opusCost)).toBe(true)
    expect(miniCost).toBeLessThan(opusCost)
    expect(unknownCost).toBe(Number.POSITIVE_INFINITY)
  })
})
