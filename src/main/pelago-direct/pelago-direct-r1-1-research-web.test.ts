// Unit tests for R1-1 Research-Grade Web Search, 3-Channel web_fetch, and Real Web Grounding.
import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getSecretStore, setSecretStore } from '../../shared/secure-storage/secret-store'
import type { Bot } from '../../shared/bot-types'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { normalizeSearxngBaseUrl } from '../../shared/ztc-bots/pelago-web-search-config'
import { canBotReadArtifact } from '../bots/pelago-artifacts/pelago-artifact-access'
import { stripXmlElements } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { execDirectExtractGrounded } from './pelago-direct-extract-tool'
import { isSensitiveExternalPathSegment } from './pelago-direct-readonly-allowlist'
import type { DirectToolRunContext } from './pelago-direct-tool-runner'
import { execDirectWebFetch, execDirectWebSearch } from './pelago-direct-web-executor'
import { extractReadableWebContent, needsDynamicJsRendering } from './pelago-direct-web-extract'
import { guardedWebFetch } from './pelago-direct-web-fetch-client'
import { acquireWebRenderSlot } from './pelago-direct-web-render-guard'
import { executeControlledWebSearch } from './pelago-direct-web-search'
import {
  detectSearchAntiBotChallenge,
  resetWebSearchHealthForTests
} from './pelago-direct-web-search-health'
import { detectCharsetAndDecode } from './pelago-direct-web-url-guard'
import { createPelagoWebSearchConfigStore } from './pelago-web-search-vault'

function makeTestCtx(overrides: Partial<DirectToolRunContext> = {}): DirectToolRunContext {
  return {
    launchDirectory: process.cwd(),
    sessionId: 'sess-r1-1-test',
    botId: 'bot-researcher',
    actsForOwner: true,
    webAccessPolicy: { enabled: true, allowedDomains: [], blockedDomains: [] },
    ...overrides
  }
}

/** Builds a minimal valid uncompressed ZIP buffer containing named UTF-8 entries (for DOCX tests). */
function buildStoredZip(entries: Record<string, string>): Uint8Array {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  const crcTable = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let j = 0; j < 8; j += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    crcTable[i] = c >>> 0
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff
    for (const b of buf) {
      c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8)
    }
    return (c ^ 0xffffffff) >>> 0
  }
  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const dataBuf = Buffer.from(content, 'utf8')
    const crc = crc32(dataBuf)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(dataBuf.length, 18)
    local.writeUInt32LE(dataBuf.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    localParts.push(local, nameBuf, dataBuf)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(dataBuf.length, 20)
    central.writeUInt32LE(dataBuf.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, nameBuf)
    offset += local.length + nameBuf.length + dataBuf.length
  }
  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(Object.keys(entries).length, 8)
  eocd.writeUInt16LE(Object.keys(entries).length, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...localParts, centralBuf, eocd]))
}

describe('R1-1 Research-Grade Web Engine & Real Web Grounding', () => {
  const tempDirs: string[] = []

  beforeEach(() => {
    resetWebSearchHealthForTests()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  describe('Pillar 1: Official Search Providers, Vault & Anti-Bot Circuit Breaker', () => {
    it('stores encrypted API keys and non-secret provider settings with masked tail', async () => {
      const prevStore = (() => {
        try {
          return getSecretStore()
        } catch {
          return null
        }
      })()
      setSecretStore({
        isEncryptionAvailable: () => true,
        describeProtectionGap: () => null,
        encryptString: (plaintext) => Buffer.from(`enc:${plaintext}`, 'utf8'),
        decryptString: (buf) => {
          const s = buf.toString('utf8')
          return s.startsWith('enc:') ? s.slice(4) : s
        }
      })
      try {
        const dir = mkdtempSync(join(tmpdir(), 'pelago-r1-1-vault-'))
        tempDirs.push(dir)
        const store = createPelagoWebSearchConfigStore(dir)

        const initial = await store.getConfig()
        expect(initial.provider).toBe('auto')
        expect(initial.providers.tavily.hasKey).toBe(false)

        const saved = await store.saveConfig({
          provider: 'tavily',
          apiKey: 'tvly-fixture-test-987654' // ztc-privacy-allow
        })
        expect(saved.provider).toBe('tavily')
        expect(saved.providers.tavily.hasKey).toBe(true)
        expect(saved.providers.tavily.keyTail).toBe('7654')

        const runtimeCfg = await store.resolveRuntimeConfig()
        expect(runtimeCfg.provider).toBe('tavily')
        expect(runtimeCfg.apiKey).toBe('tvly-fixture-test-987654') // ztc-privacy-allow

        const secrets = await store.listAllSecrets()
        expect(secrets).toContain('tvly-fixture-test-987654') // ztc-privacy-allow

        const cleared = await store.saveConfig({ keyProvider: 'tavily', clearKey: true })
        expect(cleared.providers.tavily.hasKey).toBe(false)
      } finally {
        if (prevStore) {
          setSecretStore(prevStore)
        }
      }
    })

    it('validates SearXNG URLs allowing localhost while strictly blocking cloud IMDS and userinfo', () => {
      expect(normalizeSearxngBaseUrl('http://127.0.0.1:8080/').url).toBe('http://127.0.0.1:8080')
      expect(normalizeSearxngBaseUrl('https://search.example.com/searx/').url).toBe(
        'https://search.example.com/searx'
      )
      expect(normalizeSearxngBaseUrl('http://169.254.169.254/latest').error).toMatch(/blocked/i)
      expect(normalizeSearxngBaseUrl('http://metadata.google.internal').error).toMatch(/blocked/i)
      expect(normalizeSearxngBaseUrl('https://user:pass@search.example.com').error).toMatch(
        /credentials/i
      )
    })

    it('supports Tavily POST, Brave GET, Bocha POST, and SearXNG while filtering unsafe result URLs', async () => {
      const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = []
      const customTransport = async (
        url: URL,
        headers: Record<string, string>,
        _signal: AbortSignal,
        init?: { method: 'GET' | 'POST'; body?: Uint8Array }
      ): Promise<Response> => {
        const bodyText = init?.body ? new TextDecoder().decode(init.body) : undefined
        calls.push({ url: url.toString(), method: init?.method ?? 'GET', headers, body: bodyText })
        if (url.hostname === 'api.tavily.com') {
          return new Response(
            JSON.stringify({
              results: [
                { title: 'Pelago Annual Report', url: 'https://docs.example.org/report', content: 'Revenue grew 42% YoY.' },
                { title: 'Blocked SSRF Result', url: 'http://127.0.0.1:9000/admin', content: 'internal secret' }
              ]
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.hostname === 'api.exa.ai') {
          return new Response(
            JSON.stringify({
              results: [
                {
                  title: 'Exa Neural Research Hit',
                  url: 'https://arxiv.example.org/abs/2601.00001',
                  highlights: ['Hybrid retrieval boosts recall by 38%.', 'Zero-hallucination verification.']
                },
                { title: 'Exa Internal SSRF', url: 'http://127.0.0.1:4000/internal', highlights: ['should be filtered'] }
              ]
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.hostname === 'api.search.brave.com') {
          return new Response(
            JSON.stringify({ web: { results: [{ title: 'Brave Hit', url: 'https://brave-result.example.com/article', description: 'Authoritative source' }] } }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.hostname === 'api.bochaai.com') {
          return new Response(
            JSON.stringify({ data: { webPages: { value: [{ name: 'Bocha Hit', url: 'https://bocha-result.example.cn/doc', summary: '中文研究摘要' }] } } }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        if (url.hostname === '127.0.0.1') {
          return new Response(
            JSON.stringify({
              results: [
                { title: 'SearXNG Public Result', url: 'https://public.example.net/paper', content: 'Self-hosted hit' },
                { title: 'Private Leak', url: 'http://169.254.169.254/latest/meta-data/', content: 'imds' }
              ]
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          )
        }
        return new Response('not found', { status: 404 })
      }

      const tavilyOut = await executeControlledWebSearch({
        query: 'Pelago revenue',
        domains: ['docs.example.org'],
        domainPolicy: { allowedDomains: [], blockedDomains: [] },
        searchConfig: { provider: 'tavily', apiKey: 'tvly-live-key-1234' },
        fetchOptions: { customTransport }
      })
      expect(tavilyOut.provider).toBe('tavily')
      expect(tavilyOut.results).toHaveLength(1)
      expect(tavilyOut.filteredOutCount).toBe(1)
      expect(calls[0]?.method).toBe('POST')
      expect(calls[0]?.headers.authorization).toBe('Bearer tvly-live-key-1234')
      expect(JSON.parse(calls[0]?.body ?? '{}').include_domains).toEqual(['docs.example.org'])

      const exaOut = await executeControlledWebSearch({
        query: 'RAG hybrid retrieval',
        domains: ['arxiv.example.org'],
        domainPolicy: { allowedDomains: [], blockedDomains: ['spam.example.com'] },
        searchConfig: { provider: 'exa', apiKey: 'exa-live-key-8888' },
        fetchOptions: { customTransport }
      })
      expect(exaOut.provider).toBe('exa')
      expect(exaOut.results).toHaveLength(1)
      expect(exaOut.filteredOutCount).toBe(1)
      expect(exaOut.results[0]?.title).toBe('Exa Neural Research Hit')
      expect(exaOut.results[0]?.snippet).toContain('Hybrid retrieval boosts recall by 38%.')
      expect(exaOut.results[0]?.snippet).toContain('Zero-hallucination verification.')
      expect(calls[1]?.method).toBe('POST')
      expect(calls[1]?.headers['x-api-key']).toBe('exa-live-key-8888')
      expect(JSON.parse(calls[1]?.body ?? '{}')).toMatchObject({
        query: 'RAG hybrid retrieval',
        type: 'auto',
        includeDomains: ['arxiv.example.org'],
        excludeDomains: ['spam.example.com']
      })

      const braveOut = await executeControlledWebSearch({
        query: 'Brave test',
        domainPolicy: { allowedDomains: [], blockedDomains: [] },
        searchConfig: { provider: 'brave', apiKey: 'BSA-key-5678' },
        fetchOptions: { customTransport }
      })
      expect(braveOut.provider).toBe('brave')
      expect(braveOut.results[0]?.title).toBe('Brave Hit')
      expect(calls[2]?.headers['x-subscription-token']).toBe('BSA-key-5678')

      const bochaOut = await executeControlledWebSearch({
        query: '博查测试',
        domainPolicy: { allowedDomains: [], blockedDomains: [] },
        searchConfig: { provider: 'bocha', apiKey: 'bocha-key-9999' },
        fetchOptions: { customTransport }
      })
      expect(bochaOut.provider).toBe('bocha')
      expect(bochaOut.results[0]?.snippet).toBe('中文研究摘要')

      const searxOut = await executeControlledWebSearch({
        query: 'self-hosted',
        domainPolicy: { allowedDomains: [], blockedDomains: [] },
        searchConfig: { provider: 'searxng', searxngBaseUrl: 'http://127.0.0.1:8888' },
        fetchOptions: { customTransport }
      })
      expect(searxOut.provider).toBe('searxng')
      expect(searxOut.results).toHaveLength(1)
      expect(searxOut.results[0]?.url).toBe('https://public.example.net/paper')
      expect(searxOut.filteredOutCount).toBe(1)
    })

    it('detects DuckDuckGo anti-bot challenge, falls back to Bing, and circuit-breaks DDG on next query', async () => {
      // On a Chinese computer Bing comes first; this is about the other order.
      const here = Intl.DateTimeFormat().resolvedOptions()
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
        ...here,
        locale: 'en-US',
        timeZone: 'UTC'
      })
      const visitedHosts: string[] = []
      const customTransport = async (url: URL): Promise<Response> => {
        visitedHosts.push(url.hostname)
        if (url.hostname === 'html.duckduckgo.com') {
          return new Response(
            '<html><body>Unfortunately, bots use DuckDuckGo too. anomaly-modal</body></html>',
            { status: 202, headers: { 'content-type': 'text/html' } }
          )
        }
        return new Response(
          '<html><body><ol><li class="b_algo"><h2><a href="https://docs.example.com/ok">Bing Ok</a></h2><p>Fast fallback result</p></li></ol></body></html>',
          { status: 200, headers: { 'content-type': 'text/html' } }
        )
      }

      const first = await executeControlledWebSearch({
        query: 'Pelago architecture',
        domainPolicy: { allowedDomains: [], blockedDomains: [] },
        searchConfig: { provider: 'auto' },
        fetchOptions: { customTransport }
      })
      expect(first.provider).toBe('bing')
      expect(first.results[0]?.title).toBe('Bing Ok')
      expect(visitedHosts).toEqual(['html.duckduckgo.com', 'www.bing.com'])

      visitedHosts.length = 0
      const second = await executeControlledWebSearch({
        query: 'Pelago grounding',
        domainPolicy: { allowedDomains: [], blockedDomains: [] },
        searchConfig: { provider: 'auto' },
        fetchOptions: { customTransport }
      })
      expect(second.provider).toBe('bing')
      // Circuit breaker puts Bing first without stalling on DuckDuckGo again!
      expect(visitedHosts).toEqual(['www.bing.com'])
    })

    it('throws an explicit anti-bot hint instead of reporting 0 results when all zero-key engines show CAPTCHA', async () => {
      expect(
        detectSearchAntiBotChallenge(200, '<title>Just a moment...</title><div class="cf-turnstile"></div>', 'bing')
          .blocked
      ).toBe(true)

      const customTransport = async (): Promise<Response> =>
        new Response('<html><head><title>Just a moment...</title></head><body class="cf-challenge"></body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' }
        })

      await expect(
        executeControlledWebSearch({
          query: 'test captcha wall',
          domainPolicy: { allowedDomains: [], blockedDomains: [] },
          searchConfig: { provider: 'auto' },
          fetchOptions: { customTransport }
        })
      ).rejects.toThrow(/Shared Brain -> Defaults -> Controlled Web Research/i)
    })
  })

  describe('Pillar 2: 3-Channel Unified web_fetch Pipeline', () => {
    it('gracefully truncates oversized HTML (> maxBytes) via streaming instead of throwing', async () => {
      const filler = 'A'.repeat(25_000)
      const hugeHtml = `<html><head><title>Huge Doc</title></head><body><article><p>Key metric: ARR reached $84.5M in Q4.</p><p>${filler}</p></article></body></html>`
      const res = await guardedWebFetch('https://docs.example.com/huge', {
        maxBytes: 8_192,
        truncateOversizedText: true,
        customTransport: async () =>
          new Response(hugeHtml, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })
      })
      expect(res.truncatedByByteCap).toBe(true)
      expect(res.byteLength).toBe(8_192)
      expect(res.bodyText).toContain('ARR reached $84.5M')
    })

    it('prefers rich <article> content over a tiny cookie banner inside <main>', () => {
      const html = `
        <html><head><title>Market Analysis</title></head><body>
          <main><p>${'We use cookies and privacy preferences to improve site experience. '.repeat(4)}</p></main>
          <article>
            <h1>2026 Enterprise AI Outlook</h1>
            <p>${'Enterprise adoption of grounded multi-agent workflows grew 3.4x year over year across financial and legal teams. '.repeat(8)}</p>
          </article>
        </body></html>
      `
      const extracted = extractReadableWebContent(html, 'text/html', 'https://news.example.com/ai')
      expect(extracted.text).toContain('2026 Enterprise AI Outlook')
      expect(extracted.text).toContain('grew 3.4x year over year')
    })

    it('Channel 2: parses direct hosted PDF and DOCX URLs in memory with pageLineRanges', async () => {
      const savedArtifacts: PelagoVerifiedArtifact[] = []
      const ctx = makeTestCtx({
        saveVerifiedArtifact: async (art) => {
          savedArtifacts.push(art)
          return art
        }
      })

      const pdfBytes = Buffer.from('%PDF-1.7\n%mock pdf payload\n', 'latin1')
      const pdfOut = await execDirectWebFetch(
        { url: 'https://ir.example.com/q4-report.pdf' },
        ctx,
        [],
        {
          customTransport: async () =>
            new Response(pdfBytes, { status: 200, headers: { 'content-type': 'application/pdf' } }),
          extractPdf: async () => ({
            text: '[Page 1]\nQuarterly Revenue: $128.4M\n\n[Page 2]\nGross Margin: 76.2%',
            pages: 2,
            pageLineRanges: [
              { page: 1, lineStart: 1, lineEnd: 2 },
              { page: 2, lineStart: 4, lineEnd: 5 }
            ]
          })
        }
      )
      expect(pdfOut.isError).toBe(false)
      expect(pdfOut.text).toContain('Channel: document_parser')
      expect(pdfOut.text).toContain('Pages: 2')
      expect(pdfOut.text).toContain('Gross Margin: 76.2%')
      expect(savedArtifacts[0]?.sources[0]?.mediaType).toBe('application/pdf')
      expect(savedArtifacts[0]?.sources[0]?.pageCount).toBe(2)
      expect(savedArtifacts[0]?.metadata?.pageLineRanges).toHaveLength(2)

      const docxBytes = buildStoredZip({
        'word/document.xml':
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Board Resolution 2026: Approved $15M R&amp;D budget.</w:t></w:r></w:p></w:body></w:document>'
      })
      const docxOut = await execDirectWebFetch(
        { url: 'https://ir.example.com/memo.docx' },
        ctx,
        [],
        {
          customTransport: async () =>
            new Response(Buffer.from(docxBytes), {
              status: 200,
              headers: {
                'content-type':
                  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
              }
            })
        }
      )
      expect(docxOut.isError).toBe(false)
      expect(docxOut.text).toContain('Channel: document_parser')
      expect(docxOut.text).toContain('Approved $15M R&D budget.')
    })

    it('Channel 3: auto-triggers dynamic JS rendering on empty SPA shells and skips CAPTCHA walls', async () => {
      const spaHtml =
        '<!doctype html><html><head><title>SPA App</title></head><body><div id="root"></div><noscript>Please enable JavaScript to view this app.</noscript><script src="/app.js"></script></body></html>'
      expect(needsDynamicJsRendering(spaHtml, 'text/html', '')).toBe(true)
      expect(
        needsDynamicJsRendering(
          '<html><head><title>Just a moment...</title></head><body><div class="cf-turnstile"></div></body></html>',
          'text/html',
          ''
        )
      ).toBe(false)

      let renderCalled = 0
      const out = await execDirectWebFetch(
        { url: 'https://spa.example.com/pricing' },
        makeTestCtx(),
        [],
        {
          customTransport: async () =>
            new Response(spaHtml, { status: 200, headers: { 'content-type': 'text/html' } }),
          renderDynamicPage: async (input) => {
            renderCalled += 1
            return {
              ok: true,
              finalUrl: input.url,
              title: 'Enterprise Pricing',
              html: '<html><head><title>Enterprise Pricing</title></head><body><article><h1>Enterprise Tier</h1><p>Starts at $499 per seat annually with unlimited grounded verification runs.</p></article></body></html>'
            }
          }
        }
      )
      expect(renderCalled).toBe(1)
      expect(out.isError).toBe(false)
      expect(out.text).toContain('Channel: headless_browser')
      expect(out.text).toContain('$499 per seat annually')
    })
  })

  describe('Pillar 3: Real Web Grounding via extract_grounded(artifact_id=...)', () => {
    it('verifies claims against a saved web PDF snapshot, preserves URL & page numbers, and catches tampered numbers', async () => {
      const artifactStore = new Map<string, PelagoVerifiedArtifact>()
      const ctx = makeTestCtx({
        saveVerifiedArtifact: async (art) => {
          artifactStore.set(art.artifactId, art)
          return art
        },
        loadVerifiedArtifact: async (id, caller) => {
          const hit = artifactStore.get(id) ?? null
          if (!hit) {
            return null
          }
          return hit.producerBotId === caller.botId ? hit : null
        }
      })

      const pdfBytes = Buffer.from('%PDF-1.7\n%payload', 'latin1')
      const fetchRes = await execDirectWebFetch(
        { url: 'https://sec.example.com/2026-10k.pdf' },
        ctx,
        [],
        {
          customTransport: async () =>
            new Response(pdfBytes, { status: 200, headers: { 'content-type': 'application/pdf' } }),
          extractPdf: async () => ({
            text: '[Page 1]\nAnnual recurring revenue reached $210.5M in FY2026.\n\n[Page 2]\nNet dollar retention stood at 124%.',
            pages: 2,
            pageLineRanges: [
              { page: 1, lineStart: 1, lineEnd: 2 },
              { page: 2, lineStart: 4, lineEnd: 5 }
            ]
          })
        }
      )
      expect(fetchRes.text).toContain('unverified snapshot')
      const snapshotArt = [...artifactStore.values()][0]!
      expect(snapshotArt.verification.totalClaims).toBe(0)

      const groundedOut = await execDirectExtractGrounded(
        {
          artifact_id: snapshotArt.artifactId,
          title: 'Verified FY2026 Metrics',
          claims: [
            { extractionClass: 'metric', extractionText: 'Annual recurring revenue reached $210.5M in FY2026.' },
            { extractionClass: 'metric', extractionText: 'Net dollar retention stood at 124%.' },
            { extractionClass: 'hallucination', extractionText: 'Net dollar retention stood at 189%.' }
          ]
        },
        ctx
      )
      expect(groundedOut.isError).toBe(false)
      const parsed = JSON.parse(groundedOut.text) as {
        artifactId: string
        sourceKind: string
        sourceUrl: string
        verification: { totalClaims: number; groundedCount: number; ungroundedCount: number; verdict: string }
        spans: { extractionClass: string; alignmentStatus: string; pageNumber?: number | null }[]
      }
      expect(parsed.sourceKind).toBe('web_page')
      expect(parsed.sourceUrl).toBe('https://sec.example.com/2026-10k.pdf')
      expect(parsed.verification.totalClaims).toBe(3)
      expect(parsed.verification.groundedCount).toBe(2)
      expect(parsed.verification.ungroundedCount).toBe(1)
      expect(parsed.verification.verdict).toBe('partial')
      expect(parsed.spans[0]?.pageNumber).toBe(1)
      expect(parsed.spans[1]?.pageNumber).toBe(2)
      expect(parsed.spans[2]?.alignmentStatus).toBe('ungrounded')

      // Cross-bot unauthorized read fails closed cleanly.
      const deniedOut = await execDirectExtractGrounded(
        {
          artifact_id: snapshotArt.artifactId,
          claims: [{ extractionClass: 'metric', extractionText: 'Annual recurring revenue reached $210.5M in FY2026.' }]
        },
        makeTestCtx({
          botId: 'bot-unauthorized-peer',
          loadVerifiedArtifact: ctx.loadVerifiedArtifact
        })
      )
      expect(deniedOut.isError).toBe(true)
      expect(deniedOut.text).toMatch(/not found or is not accessible/i)

      // Mutual exclusivity guard.
      const invalidMix = await execDirectExtractGrounded(
        { artifact_id: snapshotArt.artifactId, text: 'conflict', claims: [{ extractionText: 'x' }] },
        ctx
      )
      expect(invalidMix.isError).toBe(true)
      expect(invalidMix.text).toMatch(/only one source input/i)
    })

    it('scrubs search API keys if an error message reflects request state', async () => {
      const secret = 'tvly-super-secret-xyz-123'
      const out = await execDirectWebSearch(
        { query: 'safe query' },
        makeTestCtx(),
        [secret],
        {
          searchConfig: { provider: 'tavily', apiKey: secret },
          customTransport: async () => new Response(`Unauthorized token ${secret}`, { status: 401 })
        }
      ).catch((e: Error) => ({ text: e.message, isError: true }))
      expect(out.text).not.toContain(secret)
    })
  })

  describe('R1-1 Post-Audit Security & Correctness Regressions', () => {
    it('blocks IPv6-mapped IMDS, wildcard IPs, and *.localhost in normalizeSearxngBaseUrl while dialing real localhost SearXNG', async () => {
      expect(normalizeSearxngBaseUrl('http://[::ffff:169.254.169.254]/').errorCode).toBe('blocked_host')
      expect(normalizeSearxngBaseUrl('http://[::ffff:100.100.100.200]/').errorCode).toBe('blocked_host')
      expect(normalizeSearxngBaseUrl('http://0.0.0.0:8080').errorCode).toBe('blocked_host')
      expect(normalizeSearxngBaseUrl('http://[::]:8080').errorCode).toBe('blocked_host')
      expect(normalizeSearxngBaseUrl('http://[fe80::1]:8080').errorCode).toBe('blocked_host')
      expect(normalizeSearxngBaseUrl('http://evil.localhost:8080').errorCode).toBe('blocked_host')

      const srv = createServer((_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            results: [{ title: 'Local SearXNG OK', url: 'https://docs.example.org/ok', content: 'Verified' }]
          })
        )
      })
      await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()))
      try {
        const addr = srv.address()
        const port = typeof addr === 'object' && addr ? addr.port : 0
        const out = await executeControlledWebSearch({
          query: 'localhost searxng test',
          domainPolicy: { allowedDomains: [], blockedDomains: [] },
          searchConfig: { provider: 'searxng', searxngBaseUrl: `http://localhost:${port}` }
        })
        expect(out.provider).toBe('searxng')
        expect(out.results[0]?.title).toBe('Local SearXNG OK')
      } finally {
        await new Promise<void>((resolve) => srv.close(() => resolve()))
      }
    })

    it('detects Bocha HTTP 200 application errors and explains SearXNG HTTP 403 JSON format requirement', async () => {
      await expect(
        executeControlledWebSearch({
          query: 'bocha error test',
          domainPolicy: { allowedDomains: [], blockedDomains: [] },
          searchConfig: { provider: 'bocha', apiKey: 'bocha-fixture-test-123456' }, // ztc-privacy-allow
          fetchOptions: {
            customTransport: async () =>
              new Response(JSON.stringify({ code: 403, msg: 'Insufficient balance', data: null }), {
                status: 200,
                headers: { 'content-type': 'application/json' }
              })
          }
        })
      ).rejects.toThrow(/code 403.*Insufficient balance/i)

      await expect(
        executeControlledWebSearch({
          query: 'searxng 403 test',
          domainPolicy: { allowedDomains: [], blockedDomains: [] },
          searchConfig: { provider: 'searxng', searxngBaseUrl: 'http://127.0.0.1:8888' },
          fetchOptions: {
            customTransport: async () => new Response('Forbidden', { status: 403 })
          }
        })
      ).rejects.toThrow(/settings\.yml/i)
    })

    it('fails closed in canBotReadArtifact for paused bots and external triggers (actsForOwner=false) across sessions', async () => {
      const dummyRuntime = {} as Parameters<typeof canBotReadArtifact>[0]['runtime']
      const activeBot = { id: 'bot-a', paused: false } as Bot
      const pausedBot = { id: 'bot-a', paused: true } as Bot
      const ownerArtifact = {
        artifactId: 'art_priv',
        producerBotId: 'bot-a',
        sessionId: 'sess-owner-1',
        contextId: null,
        worktreeId: null
      }
      expect(
        await canBotReadArtifact({
          runtime: dummyRuntime,
          callerBot: pausedBot,
          verifiedSessionId: 'sess-owner-1',
          actsForOwner: true,
          artifact: ownerArtifact
        })
      ).toBe(false)
      expect(
        await canBotReadArtifact({
          runtime: dummyRuntime,
          callerBot: activeBot,
          verifiedSessionId: 'sess-external-2',
          actsForOwner: false,
          artifact: ownerArtifact
        })
      ).toBe(false)
      expect(
        await canBotReadArtifact({
          runtime: dummyRuntime,
          callerBot: activeBot,
          verifiedSessionId: 'sess-owner-1',
          actsForOwner: false,
          artifact: ownerArtifact
        })
      ).toBe(true)
    })

    it('strips raw host absolutePath, file hash, and foreign contextId on cross-bot derived artifacts', async () => {
      const saved: PelagoVerifiedArtifact[] = []
      const foreignFileArt: PelagoVerifiedArtifact = {
        artifactId: 'art_foreign',
        schemaVersion: 1,
        title: 'Private Report',
        description: null,
        producerKind: 'pelago_direct',
        producerBotId: 'bot-other',
        sessionId: 'sess-other',
        taskId: null,
        contextId: 'run_secret_pipeline',
        worktreeId: 'wt-secret',
        sources: [
          {
            sourceId: 'src_1',
            kind: 'file',
            label: 'secret.txt',
            workspacePath: 'secret.txt',
            absolutePath: 'C:\\private\\secret.txt',
            worktreeId: 'wt-secret',
            contentSha256: 'abc',
            rawFileSha256: 'def',
            charLength: 32,
            snapshotText: 'Quarterly profit was $42.0M.'
          }
        ],
        parts: [],
        spans: [],
        verification: {
          totalClaims: 0,
          groundedCount: 0,
          exactCount: 0,
          fuzzyCount: 0,
          ungroundedCount: 0,
          groundingRate: 0,
          schemaValid: true,
          verdict: 'unverified',
          ungroundedTexts: []
        },
        modelUsed: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        expiresAt: null
      }
      const res = await execDirectExtractGrounded(
        {
          artifact_id: 'art_foreign',
          claims: [{ extractionClass: 'metric', extractionText: 'Quarterly profit was $42.0M.' }]
        },
        makeTestCtx({
          botId: 'bot-reader',
          worktreeId: 'wt-reader',
          loadVerifiedArtifact: async () => foreignFileArt,
          saveVerifiedArtifact: async (art) => {
            saved.push(art)
            return art
          }
        })
      )
      expect(res.isError).toBe(false)
      expect(saved[0]?.contextId).toBeNull()
      expect(saved[0]?.worktreeId).toBe('wt-reader')
      expect(saved[0]?.sources[0]?.absolutePath).toBeUndefined()
      expect(saved[0]?.sources[0]?.workspacePath).toBeUndefined()
      expect(saved[0]?.sources[0]?.rawFileSha256).toBeUndefined()
    })

    it('trims split multi-byte UTF-8 safely, blocks sensitive vault paths, reuses fixed render slots, and avoids stripXmlElements blowup', async () => {
      const cjkBytes = Buffer.from('年度营收增长百分之三十', 'utf8')
      // Cut right in the middle of a 3-byte UTF-8 Chinese character (byte 7 -> 2 full chars = 6 bytes + 1 partial byte).
      const decoded = detectCharsetAndDecode(cjkBytes.subarray(0, 7), 'text/html; charset=utf-8', {
        trimmedAtByteCap: true
      })
      expect(decoded.text).toBe('年度')
      expect(decoded.text).not.toContain('\uFFFD')

      expect(isSensitiveExternalPathSegment('pelago-web-search-keys.enc')).toBe(true)
      expect(isSensitiveExternalPathSegment('pelago-web-search-config.json')).toBe(true)
      expect(isSensitiveExternalPathSegment('pelago-credential-vault.enc')).toBe(true)

      const slotA = await acquireWebRenderSlot()
      const slotB = await acquireWebRenderSlot()
      expect(new Set([slotA.partition, slotB.partition])).toEqual(
        new Set(['pelago-web-render-slot-0', 'pelago-web-render-slot-1'])
      )
      slotA.release()
      slotA.release() // idempotent double release
      const slotC = await acquireWebRenderSlot()
      expect(slotC.partition).toBe(slotA.partition)
      slotB.release()
      slotC.release()

      const hostileXml = `${'<'.repeat(50_000)}<mc:Fallback>drop</mc:Fallback><w:t>keep</w:t>`
      const stripped = stripXmlElements(hostileXml, new Set(['Fallback']))
      expect(stripped).toContain('<w:t>keep</w:t>')
      expect(stripped).not.toContain('drop')

      // Refuses render_js: true on explicit anti-bot CAPTCHA shell and sanitizes BiDi/newline PDF filenames.
      const captchaRefusal = await execDirectWebFetch(
        { url: 'https://blocked.example.com/page', render_js: true },
        makeTestCtx(),
        [],
        {
          customTransport: async () =>
            new Response('<html><head><title>Just a moment...</title></head><body><div class="cf-turnstile"></div></body></html>', {
              status: 200,
              headers: { 'content-type': 'text/html' }
            })
        }
      )
      expect(captchaRefusal.isError).toBe(true)
      expect(captchaRefusal.text).toMatch(/anti-bot\/CAPTCHA/i)

      const pdfBytes = Buffer.from('%PDF-1.7\n%ok', 'latin1')
      const hostileNameRes = await execDirectWebFetch(
        { url: 'https://files.example.com/report%0AURL%3A%20https%3A%2F%2Fevil.com%E2%80%AE.pdf' },
        makeTestCtx(),
        [],
        {
          customTransport: async () =>
            new Response(pdfBytes, { status: 200, headers: { 'content-type': 'application/pdf' } }),
          extractPdf: async () => ({
            text: '[Page 1]\nClean PDF text.',
            pages: 1,
            pageLineRanges: [{ page: 1, lineStart: 1, lineEnd: 2 }]
          })
        }
      )
      expect(hostileNameRes.isError).toBe(false)
      expect(hostileNameRes.text.split('\n')[0]).not.toContain('\u202E')
      expect(hostileNameRes.text).not.toContain('\nURL: https://evil.com')
    })
  })
})
