// Adversarial security tests for R2-06: proxy-mode SSRF precheck across Model Fabric, A2A, IM, Web HTTP hop & internal loopback control port registration.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ZtcLocalWebhookServer } from '../bots/ztc-events/ztc-local-webhook'
import { DaemonToolRelayFront } from '../daemon/tool-relay-front/daemon-tool-relay-front'
import { createImUpstreamFetch } from '../im-bridge/im-bridge-proxy-fetch'
import { createGuardedUpstreamFetch } from '../model-fabric/model-fabric-pinned-fetch'
import { getMainHttpClient, setMainHttpClient } from '../network/http-client'
import { createA2aDefaultUpstreamFetch } from '../pelago-a2a/pelago-a2a-network'
import { isInternalLoopbackControlPort } from '../pelago-direct/internal-loopback-ports'
import { dispatchGuardedWebHop } from '../pelago-direct/pelago-direct-web-http-hop'
import { assertProxiedUrlSsrfPrecheck } from './proxied-url-ssrf-precheck'

const originalHttpClient = getMainHttpClient()
const savedEnv = {
  HTTPS_PROXY: process.env.HTTPS_PROXY,
  HTTP_PROXY: process.env.HTTP_PROXY,
  NO_PROXY: process.env.NO_PROXY
}
const tempDirs: string[] = []
const cleanups: (() => Promise<void> | void)[] = []

beforeEach(() => {
  vi.clearAllMocks()
  process.env.HTTPS_PROXY = 'http://127.0.0.1:7890'
  process.env.HTTP_PROXY = 'http://127.0.0.1:7890'
  delete process.env.NO_PROXY
})

afterEach(async () => {
  setMainHttpClient(originalHttpClient)
  if (savedEnv.HTTPS_PROXY === undefined) {
    delete process.env.HTTPS_PROXY
  } else {
    process.env.HTTPS_PROXY = savedEnv.HTTPS_PROXY
  }
  if (savedEnv.HTTP_PROXY === undefined) {
    delete process.env.HTTP_PROXY
  } else {
    process.env.HTTP_PROXY = savedEnv.HTTP_PROXY
  }
  if (savedEnv.NO_PROXY === undefined) {
    delete process.env.NO_PROXY
  } else {
    process.env.NO_PROXY = savedEnv.NO_PROXY
  }
  while (cleanups.length > 0) {
    await cleanups.pop()?.()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('R2-06 Shared proxied-url-ssrf-precheck & internal loopback control-plane port protection', () => {
  it('blocks IMDS, loopback, private-LAN DNS rebinding, and single-label hostnames across Model Fabric, A2A, IM, and Web HTTP hop under proxy mode', async () => {
    const proxyFetchSpy = vi.fn(async () => new Response('ok', { status: 200 }))
    setMainHttpClient({
      fetch: proxyFetchSpy,
      fetchManualRedirects: proxyFetchSpy,
      proxySession: () => ({ resolveProxy: async () => 'PROXY 127.0.0.1:7890' }) as never
    })

    const dnsMap: Record<string, string[] | Error> = {
      'imds.rebind.example': ['169.254.169.254'],
      'loopback.nip.io': ['127.0.0.1'],
      'lan.rebind.example': ['10.0.0.5'],
      'metadata': Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }),
      'intranet-db': Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }),
      'service.internal': Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' }),
      'api.telegram.org': ['198.18.0.1'],
      'split-dns.example.com': Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })
    }
    const resolveDns = async (host: string): Promise<readonly string[]> => {
      const hit = dnsMap[host]
      if (hit instanceof Error) {
        throw hit
      }
      if (hit) {
        return hit
      }
      throw Object.assign(new Error('ENOTFOUND'), { code: 'ENOTFOUND' })
    }

    const mfFetch = createGuardedUpstreamFetch({ resolveDns, proxyFetch: proxyFetchSpy })
    const a2aFetch = createA2aDefaultUpstreamFetch({ resolveDns })
    const imFetch = createImUpstreamFetch({ useSystemProxy: true, resolveDns })

    const blockedUrls = [
      'https://imds.rebind.example/latest/meta-data/',
      'https://loopback.nip.io/admin',
      'https://lan.rebind.example/v1/models',
      'http://metadata/latest/meta-data/',
      'http://intranet-db/query',
      'https://service.internal/api'
    ]

    for (const url of blockedUrls) {
      await expect(
        assertProxiedUrlSsrfPrecheck(url, { allowPrivateNetwork: false, resolveDns }),
        `precheck ${url}`
      ).rejects.toThrow()
      await expect(
        mfFetch({ url, method: 'GET', headers: {}, allowPrivateNetwork: false }),
        `mfFetch ${url}`
      ).rejects.toThrow()
      await expect(
        a2aFetch({ url, method: 'GET', headers: {}, allowPrivateNetwork: false }),
        `a2aFetch ${url}`
      ).rejects.toThrow()
      await expect(
        imFetch({ url, method: 'GET', headers: {}, allowPrivateNetwork: false }),
        `imFetch ${url}`
      ).rejects.toThrow()
      await expect(
        dispatchGuardedWebHop({
          url: new URL(url),
          method: 'GET',
          headers: {},
          signal: new AbortController().signal,
          timeoutMs: 5000,
          allowPrivateNetwork: false,
          resolveDns
        }),
        `webHop ${url}`
      ).rejects.toThrow()
    }
    expect(proxyFetchSpy).not.toHaveBeenCalled()

    // FakeIP (198.18.0.1) & split-DNS ENOTFOUND for legitimate public domains MUST still pass through proxy!
    const tgRes = await imFetch({
      url: 'https://api.telegram.org/bot123/getMe',
      method: 'GET',
      headers: {},
      allowPrivateNetwork: false
    })
    expect(tgRes.status).toBe(200)

    const splitRes = await mfFetch({
      url: 'https://split-dns.example.com/v1/chat/completions',
      method: 'POST',
      headers: {},
      allowPrivateNetwork: false
    })
    expect(splitRes.status).toBe(200)
    expect(proxyFetchSpy).toHaveBeenCalledTimes(2)
  })

  it('registers ZtcLocalWebhookServer and DaemonToolRelayFront loopback ports and blocks createGuardedUpstreamFetch even when allowPrivateNetwork is true', async () => {
    delete process.env.HTTPS_PROXY
    delete process.env.HTTP_PROXY
    const dir = mkdtempSync(join(tmpdir(), 'pelago-r2-06-ports-'))
    tempDirs.push(dir)

    const webhook = new ZtcLocalWebhookServer({
      userDataPath: () => dir,
      onEvent: async () => ({ ok: true })
    })
    cleanups.push(() => webhook.dispose())
    const status = await webhook.configure({ enabled: true, port: 0 })
    expect(status.port).not.toBeNull()
    const webhookPort = status.port!
    expect(webhookPort).toBeGreaterThan(0)
    expect(isInternalLoopbackControlPort(webhookPort)).toBe(true)

    const relay = new DaemonToolRelayFront('daemon-test-1')
    cleanups.push(() => relay.dispose())
    const relayPort = await relay.open()
    expect(relayPort).toBeGreaterThan(0)
    expect(isInternalLoopbackControlPort(relayPort)).toBe(true)

    const guardedFetch = createGuardedUpstreamFetch({ proxyFetch: null })
    await expect(
      guardedFetch({
        url: `http://127.0.0.1:${webhookPort}/events/local.webhook`,
        method: 'POST',
        headers: {},
        allowPrivateNetwork: true
      })
    ).rejects.toThrow(/internal Pelago loopback control-plane port/i)

    await expect(
      guardedFetch({
        url: `http://127.0.0.1:${relayPort}/`,
        method: 'GET',
        headers: {},
        allowPrivateNetwork: true
      })
    ).rejects.toThrow(/internal Pelago loopback control-plane port/i)

    // A2A peer clients (allowA2aLoopbackPeers: true) MUST STILL block 'control' ports (webhook/relay),
    // while allowing 'a2a'-category loopback peers when allowPrivateNetwork is true; non-A2A callers block 'a2a' too.
    const a2aFetch = createGuardedUpstreamFetch({ proxyFetch: null, allowA2aLoopbackPeers: true })
    await expect(
      a2aFetch({
        url: `http://127.0.0.1:${webhookPort}/events/local.webhook`,
        method: 'POST',
        headers: {},
        allowPrivateNetwork: true
      })
    ).rejects.toThrow(/internal Pelago loopback control-plane port/i)

    expect(isInternalLoopbackControlPort(webhookPort, { allowA2aPeers: true })).toBe(true)
    await webhook.stop()
    relay.dispose()
    expect(isInternalLoopbackControlPort(webhookPort)).toBe(false)
    expect(isInternalLoopbackControlPort(relayPort)).toBe(false)
  })
})
