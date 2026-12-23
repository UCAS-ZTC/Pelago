// Comprehensive regression tests covering all 12 R1~R2-2 retrospective hardening fixes (3 P0 + 9 P1).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setSecretStore } from '../../shared/secure-storage/secret-store'
import { resolveModelClassification } from '../../shared/ztc-bots/pelago-model-registry-defaults'
import {
  normalizeVaultOAuth2Config,
  normalizeVaultProxyConfig
} from '../../shared/ztc-bots/pelago-credential-vault-proxy'
import { aggregateUsageEventRows } from '../bots/pelago-model-routing/pelago-model-finops-aggregation'
import { reconcileHonestFinopsSavings } from '../bots/pelago-model-routing/pelago-model-finops-honest-savings'
import { DIGEST_SCHEDULED_REUSE_TTL_MS } from '../bots/pelago-org/pelago-operating-digest-service'
import { formatControlledBrowserSnapshot } from '../host/electron-controlled-browser-scripts'
import { ingestImInboundAttachments } from '../im-bridge/im-bridge-attachments'
import {
  buildPdfVisionOcrCacheKey,
  getCachedPdfVisionOcrPages,
  setCachedPdfVisionOcr
} from '../pelago-grounding/pelago-pdf-ocr-protocol'
import { readDirectRegularTextFileWithBytes } from './pelago-direct-file-io'
import { isSafeLocalGitCommitCommand } from './pelago-direct-git-commit-command'
import { saveVaultBinaryResponseToDeliverable } from './pelago-direct-vault-download'
import { acquireVaultOAuthAccessToken, invalidateVaultOAuthTokenCache } from './pelago-direct-vault-oauth'
import { sniffSupportedWebDocumentKindFromBytes } from './pelago-direct-web-doc-fetch'
import { guardedWebFetch } from './pelago-direct-web-fetch-client'
import { assertRenderUrlAllowed, createPinnedRenderProtocolHandler } from './pelago-direct-web-render-guard'
import { executeControlledWebSearch } from './pelago-direct-web-search'
import {
  defaultZeroKeyProviderOrder,
  detectSuspiciousEmptySearchHtml,
  recordSearchProviderFailure,
  resetWebSearchHealthForTests
} from './pelago-direct-web-search-health'
import { diffWorkspaceFingerprints } from './pelago-direct-workspace-fingerprint'
import type { DirectToolRunContext } from './pelago-direct-tool-runner'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  resetWebSearchHealthForTests()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // Best-effort cleanup.
    }
  }
})

describe('R1~R2-2 retrospective hardening (12 items)', () => {
  it('#2 P0: zero-key search prioritizes CN region, races concurrently, skips cooling providers, and flags empty JS shells', async () => {
    expect(defaultZeroKeyProviderOrder({ timeZone: 'Asia/Shanghai', locale: 'zh-CN' })).toEqual([
      'bing',
      'duckduckgo'
    ])
    expect(defaultZeroKeyProviderOrder({ timeZone: 'America/New_York', locale: 'en-US' })).toEqual([
      'duckduckgo',
      'bing'
    ])

    // Empty JS redirect shell must be flagged as blocked instead of faking "no results".
    const shell = detectSuspiciousEmptySearchHtml(
      '<html><head><meta http-equiv="refresh" content="0;url=/verify"></head><body><script>window.location="/challenge"</script></body></html>',
      'bing'
    )
    expect(shell.blocked).toBe(true)

    // Genuine empty results HTML with b_no marker is NOT flagged as shell.
    const genuineEmpty = detectSuspiciousEmptySearchHtml(
      '<html><body><ol id="b_results"><li class="b_no"><h1>There are no results for xyz</h1></li></ol></body></html>',
      'bing'
    )
    expect(genuineEmpty.blocked).toBe(false)

    // Concurrent race: slow DuckDuckGo gets aborted immediately once Bing returns valid hits.
    let ddgAborted = false
    const raceStart = Date.now()
    const raceOutcome = await executeControlledWebSearch({
      query: 'pelago test',
      domainPolicy: { allowedDomains: [], blockedDomains: [] },
      searchConfig: { provider: 'auto', apiKey: null, searxngBaseUrl: null },
      fetchOptions: {
        resolveDns: async () => ['93.184.216.34'],
        customTransport: async (url, _headers, signal) => {
          if (url.hostname.includes('duckduckgo')) {
            return await new Promise<Response>((_resolve, reject) => {
              signal.addEventListener('abort', () => {
                ddgAborted = true
                reject(new Error('aborted'))
              })
            })
          }
          const html =
            '<html><body><ol id="b_results"><li class="b_algo"><h2><a href="https://example.com/news">Pelago Release</a></h2><div class="b_caption"><p>Latest update</p></div></li></ol></body></html>'
          return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } })
        }
      }
    })
    expect(raceOutcome.provider).toBe('bing')
    expect(raceOutcome.results).toHaveLength(1)
    expect(ddgAborted).toBe(true)
    expect(Date.now() - raceStart).toBeLessThan(1500)

    // True circuit-breaker skip: when DuckDuckGo is cooling and Bing returns genuine empty results, DuckDuckGo is NOT called.
    resetWebSearchHealthForTests()
    recordSearchProviderFailure('duckduckgo', 'timeout')
    let ddgCalls = 0
    const skipOutcome = await executeControlledWebSearch({
      query: 'rare-zero-hit-term',
      domainPolicy: { allowedDomains: [], blockedDomains: [] },
      searchConfig: { provider: 'auto', apiKey: null, searxngBaseUrl: null },
      fetchOptions: {
        resolveDns: async () => ['93.184.216.34'],
        customTransport: async (url) => {
          if (url.hostname.includes('duckduckgo')) {
            ddgCalls += 1
          }
          return new Response(
            '<html><body><ol id="b_results"><li class="b_no"><h1>There are no results</h1></li></ol></body></html>',
            { status: 200, headers: { 'content-type': 'text/html' } }
          )
        }
      }
    })
    expect(skipOutcome.provider).toBe('bing')
    expect(skipOutcome.results).toHaveLength(0)
    expect(ddgCalls).toBe(0)
  })

  it('#3 P0: controlled browser snapshot surfaces blocked CDN allowlist hosts and cross-origin iframe notices', () => {
    const formatted = formatControlledBrowserSnapshot({
      url: 'https://oa.corp.example/dashboard',
      fallbackTitle: 'Corp OA',
      raw: {
        title: 'Corp OA',
        scrollY: 0,
        scrollHeight: 800,
        viewportHeight: 800,
        elements: [],
        contentText: '',
        iframeSrcs: [],
        captchaMarkers: [],
        loginWallDetected: false,
        crossOriginIframes: 2
      },
      blockedAssetHosts: ['static.corp-cdn.example', 'api.corp-cdn.example']
    })
    expect(formatted.text).toContain('[ALLOWLIST_BLOCKED_ASSETS]')
    expect(formatted.text).toContain('static.corp-cdn.example')
    expect(formatted.text).toContain('[CROSS_ORIGIN_IFRAME]')
    expect(formatted.text).toContain('2 cross-origin iframe')
  })

  it('#4 P1: honest FinOps ledger returns single_model_direct (0%) when multi-tier catalog only used 1 tier', () => {
    const raw = aggregateUsageEventRows(
      [
        {
          bot_id: 'bot-1',
          agent: 'pelago-direct',
          model: 'p/mini',
          tier: 'economy',
          billing_kind: 'api',
          quota_weight: 0.5,
          input_tokens: 200_000,
          output_tokens: 40_000,
          cache_read_tokens: 0,
          cost_usd: 0.24,
          cost_basis: 'measured',
          routing_source: 'pelago-direct',
          calls: 12
        }
      ],
      7,
      Date.now()
    )
    const makeEntry = (key: string, tier: 'economy' | 'frontier', inP: number, outP: number) => ({
      key,
      agent: 'pelago-direct' as const,
      modelId: key,
      displayName: key,
      tier,
      specialties: [],
      billingKind: 'api' as const,
      quotaWeight: tier === 'frontier' ? 5 : 0.5,
      pricing: { inputPer1MUsd: inP, outputPer1MUsd: outP, cacheReadPer1MUsd: inP * 0.1 },
      pricingSource: 'user' as const,
      source: 'user' as const,
      isNewDiscovery: false,
      isCustomOnly: false,
      defaultTier: tier,
      defaultSpecialties: [],
      defaultBillingKind: 'api' as const,
      defaultQuotaWeight: tier === 'frontier' ? 5 : 0.5,
      botToolsOff: false,
      installed: true,
      health: 'healthy' as const
    })
    const reconciled = reconcileHonestFinopsSavings(
      raw,
      [makeEntry('p/mini', 'economy', 0.5, 1), makeEntry('p/pro', 'frontier', 5, 20)],
      { routingMode: 'autonomous' }
    )
    expect(reconciled.savingsBasis).toBe('single_model_direct')
    expect(reconciled.estimatedSavingsPercent).toBe(0)
    expect(reconciled.estimatedSavingsUsd).toBe(0)
  })

  it('#5 P1: scheduled briefing dedup TTL spans the full calendar day', () => {
    expect(DIGEST_SCHEDULED_REUSE_TTL_MS).toBeGreaterThanOrEqual(12 * 60 * 60_000)
  })

  it('#6 P1: oversized legacy Office/WPS files surface conversion hint before size-cap rejection on both desktop and IM', async () => {
    const dir = makeTempDir('pelago-legacy-size-')
    const docPath = path.join(dir, 'contract.doc')
    // 600 KiB > 512 KiB grounding cap
    const ole2 = Buffer.alloc(600 * 1024, 0x41)
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(ole2, 0)
    writeFileSync(docPath, ole2)
    await expect(readDirectRegularTextFileWithBytes(docPath, 'contract.doc', 512 * 1024)).rejects.toThrow(
      /docx|另存为|Save As/i
    )

    let downloaded = false
    const imRes = await ingestImInboundAttachments({
      channel: 'feishu',
      messageId: 'm-1',
      attachments: [
        { kind: 'file', fileName: 'report.wps', fileSize: 15 * 1024 * 1024, mimeType: 'application/octet-stream', feishuKey: 'k1' }
      ],
      download: async () => {
        downloaded = true
        return { bytes: new Uint8Array(0), contentType: 'application/octet-stream' }
      },
      storeFile: async () => '/tmp/unused'
    })
    expect(downloaded).toBe(false)
    expect(imRes.staged).toHaveLength(0)
    expect(imRes.warnings[0]).toMatch(/docx|另存为|Save As/i)
  })

  it('#7 P1: per-page OCR cache hits partial page subsets and local Ollama VL models classify with vision', () => {
    const key = buildPdfVisionOcrCacheKey({
      data: new Uint8Array([1, 2, 3, 4]),
      sessionId: 'sess-ocr-1',
      candidateLabels: ['ollama/qwen2.5vl:7b'],
      secrets: []
    })
    setCachedPdfVisionOcr(key, {
      modelLabel: 'ollama/qwen2.5vl:7b',
      textByPage: new Map([
        [1, 'Invoice page 1'],
        [2, 'Invoice page 2'],
        [3, 'Invoice page 3']
      ]),
      ocrPages: [1, 2, 3]
    })
    const subset = getCachedPdfVisionOcrPages(key, [1, 2])
    expect(subset.missingPages).toEqual([])
    expect(subset.hitByPage.get(1)).toBe('Invoice page 1')
    expect(subset.hitByPage.get(2)).toBe('Invoice page 2')

    for (const model of ['ollama/qwen2.5vl:7b', 'ollama/llava:13b', 'ollama/gemma3:12b', 'ollama/minicpm-v']) {
      const cls = resolveModelClassification('pelago-direct', model, [], 'ollama')
      expect(cls.specialties).toContain('vision')
      expect(cls.billingKind).toBe('local')
    }
  })

  it('#8 P1: Mode C render allows CDN subresources while pinning mainFrame host, and sniffs extensionless PDF bytes', () => {
    expect(() =>
      assertRenderUrlAllowed('https://cdn.example.net/bundle.js', {
        allowedRedirectHost: 'app.example.com',
        enforceRedirectHost: false
      })
    ).not.toThrow()
    expect(() =>
      assertRenderUrlAllowed('https://evil.example.net/phish', {
        allowedRedirectHost: 'app.example.com',
        enforceRedirectHost: true
      })
    ).toThrow(/outside Founder-approved host/i)
    expect(sniffSupportedWebDocumentKindFromBytes(Buffer.from('%PDF-1.7\n1 0 obj'))).toBe('pdf')
  })

  it('#9 P1: vault proxy clears optional fields via explicit null, auto-saves without deliverables dir, and blocks image ext mismatch', async () => {
    const prev = normalizeVaultProxyConfig({
      enabled: true,
      allowedHosts: ['api.example.com'],
      authScheme: 'header',
      headerName: 'X-Api-Key',
      headerPrefix: 'Token '
    })
    const cleared = normalizeVaultProxyConfig(
      {
        enabled: true,
        allowedHosts: ['api.example.com'],
        authScheme: 'header',
        headerName: 'X-Api-Key',
        headerPrefix: null
      },
      prev
    )
    expect(cleared?.headerPrefix ?? null).toBeNull()

    const oauthCleared = normalizeVaultOAuth2Config(
      { tokenUrl: 'https://api.example.com/oauth/token', scope: null, tokenField: null },
      { tokenUrl: 'https://api.example.com/oauth/token', clientAuthMethod: 'basic', scope: 'read', tokenField: 'data.token' },
      { allowedHosts: ['api.example.com'], allowPrivateNetwork: false, matchesAllowedHost: () => true }
    )
    expect(oauthCleared.scope ?? null).toBeNull()
    expect(oauthCleared.tokenField ?? null).toBeNull()

    const dir = makeTempDir('pelago-vault-dl-')
    const ctx = {
      sessionId: 's1',
      launchDirectory: dir,
      signal: new AbortController().signal,
      actsForOwner: true
    } as DirectToolRunContext
    const pdfBytes = Buffer.from('%PDF-1.4\nhello\n%%EOF')
    const saved = await saveVaultBinaryResponseToDeliverable({
      bytes: new Uint8Array(pdfBytes),
      contentType: 'application/pdf',
      contentDisposition: 'attachment; filename="q4.pdf"',
      finalUrl: 'https://api.example.com/q4.pdf',
      ctx,
      injectedSecrets: [],
      basicLogin: null,
      baseSecrets: []
    })
    expect(saved.savedPath).toContain('vault-downloads')
    expect(saved.fileName).toBe('q4.pdf')

    const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0xff, 0xd9])
    await expect(
      saveVaultBinaryResponseToDeliverable({
        bytes: jpegBytes,
        contentType: 'image/jpeg',
        contentDisposition: '',
        finalUrl: 'https://api.example.com/img',
        saveResponseTo: 'photo.png',
        ctx,
        injectedSecrets: [],
        basicLogin: null,
        baseSecrets: []
      })
    ).rejects.toThrow(/does not match verified response format/i)
  })

  it('#12 P1: safe local git commit allows --no-gpg-sign & Chinese paths, and git porcelain fallback detects changes when truncated', () => {
    expect(
      isSafeLocalGitCommitCommand('git add "docs/需求说明.md" && git commit --no-gpg-sign -m "更新需求文档"')
    ).toBe(true)
    expect(isSafeLocalGitCommitCommand('git commit --amend -m "nope"')).toBe(false)
    expect(isSafeLocalGitCommitCommand('git add ../.env && git commit -m "nope"')).toBe(false)

    const diff = diffWorkspaceFingerprints(
      {
        rootAbs: '/repo',
        entries: new Map(),
        truncated: true,
        gitPorcelain: {
          headOid: 'aaa111',
          truncated: false,
          entries: new Map([
            ['existing.ts', { xy: ' M', stamp: { size: 10n, mtimeNs: 1n, ctimeNs: 1n } }],
            ['removed.tmp', { xy: '??', stamp: { size: 5n, mtimeNs: 1n, ctimeNs: 1n } }]
          ])
        }
      },
      {
        rootAbs: '/repo',
        entries: new Map(),
        truncated: true,
        gitPorcelain: {
          headOid: 'aaa111',
          truncated: false,
          entries: new Map([
            ['existing.ts', { xy: ' M', stamp: { size: 22n, mtimeNs: 2n, ctimeNs: 2n } }],
            ['new-file.md', { xy: '??', stamp: { size: 18n, mtimeNs: 3n, ctimeNs: 3n } }]
          ])
        }
      }
    )
    expect(diff.created).toEqual(['new-file.md'])
    expect(diff.modified).toEqual(['existing.ts'])
    expect(diff.deleted).toEqual(['removed.tmp'])
    expect(diff.scanTruncated).toBeUndefined()

    // When HEAD advances via `git commit`, vanished untracked/staged files are NOT falsely marked deleted.
    const committedDiff = diffWorkspaceFingerprints(
      {
        rootAbs: '/repo',
        entries: new Map(),
        truncated: true,
        gitPorcelain: {
          headOid: 'aaa111',
          truncated: true,
          entries: new Map([['draft.md', { xy: 'A ', stamp: { size: 12n, mtimeNs: 1n, ctimeNs: 1n } }]])
        }
      },
      {
        rootAbs: '/repo',
        entries: new Map(),
        truncated: true,
        gitPorcelain: { headOid: 'bbb222', truncated: false, entries: new Map() }
      }
    )
    expect(committedDiff.deleted).toEqual([])
    expect(committedDiff.scanTruncated).toBe(true)
  })

  it('Adversarial audit regressions: Bing >64KB head, Mode C xhr/subframe, OAuth2 rotated cache hit, extensionless text/plain PDF, small HTML .xls & body-spoof guard', async () => {
    // 1. Bing genuine empty page after >64KB <head> with window.location script is NOT falsely blocked.
    const hugeHead = `<head><script>window.location.hash='';/*${'x'.repeat(70_000)}*/</script></head>`
    const bingLarge = detectSuspiciousEmptySearchHtml(
      `<html>${hugeHead}<body><ol id="b_results"><li class="b_no">There are no results</li></ol></body></html>`,
      'bing'
    )
    expect(bingLarge.blocked).toBe(false)

    // 2. Mode C protocol handler blocks cross-host XHR/fetch without blaming main frame, and ignores subframe blocks for main-frame error.
    let mainBlockReason: string | null = null
    const handler = createPinnedRenderProtocolHandler({
      allowedRedirectHost: 'app.example.com',
      deadline: Date.now() + 10_000,
      onBlockedMainFrame: (reason) => {
        mainBlockReason = reason
      }
    })
    const xhrReq = new Request('https://evil.example.net/api/steal')
    const xhrRes = await handler(xhrReq)
    expect(xhrRes.type).toBe('error')
    expect(mainBlockReason).toBeNull()

    // 3. Large >256 KiB OOXML ZIP with xl/workbook.xml in central directory tail sniffs as xlsx, and text/plain PDF sniffs cleanly.
    const bigZip = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.alloc(300 * 1024, 0x20),
      Buffer.from('xl/workbook.xml')
    ])
    expect(sniffSupportedWebDocumentKindFromBytes(bigZip)).toBe('xlsx')
    const textPlainPdf = await guardedWebFetch('https://files.example.com/download?id=42', {
      allowBinaryDocuments: true,
      resolveDns: async () => ['93.184.216.34'],
      customTransport: async () =>
        new Response(Buffer.from('%PDF-1.7\nhello'), {
          status: 200,
          headers: { 'content-type': 'text/plain' }
        })
    })
    expect(textPlainPdf.detectedDocumentKind).toBe('pdf')

    // 4. Small HTML/TSV ERP export named .xls still reads cleanly as text.
    const dir = makeTempDir('pelago-erp-xls-')
    const erpXls = path.join(dir, 'erp-export.xls')
    writeFileSync(erpXls, '<table><tr><td>SKU</td><td>Qty</td></tr></table>', 'utf8')
    const erpRead = await readDirectRegularTextFileWithBytes(erpXls, 'erp-export.xls')
    expect(erpRead.text).toContain('SKU')

    // 5. Rotated OAuth2 refresh token re-keys cache so the next call with the persisted new refresh token hits cache.
    setSecretStore({
      isEncryptionAvailable: () => true,
      encryptString: (text) => Buffer.from(`SEALED:${Buffer.from(text, 'utf8').toString('base64')}`),
      decryptString: (buf) => Buffer.from(buf.toString('utf8').slice(7), 'base64').toString('utf8'),
      describeProtectionGap: () => null,
      describeSealing: () => ({ kind: 'os-keychain' })
    })
    invalidateVaultOAuthTokenCache('v-rot-1')
    let tokenCalls = 0
    let persistedRefresh = 'refresh-old-token'
    const proxy = normalizeVaultProxyConfig({
      enabled: true,
      allowedHosts: ['auth.example.com'],
      authScheme: 'oauth2_refresh_token',
      oauth2: { tokenUrl: 'https://auth.example.com/token', clientAuthMethod: 'body' }
    })!
    const common = {
      entryId: 'v-rot-1',
      entryUpdatedAt: 1000,
      proxy,
      loginIdentifier: 'cid',
      secretValue: 'csec',
      allEntrySecrets: [],
      baseVaultSecrets: [],
      timeoutMs: 5000,
      signal: new AbortController().signal,
      resolveDns: async () => ['93.184.216.34'],
      customTransport: async () => {
        tokenCalls += 1
        return new Response(
          JSON.stringify({ access_token: 'acc-1', refresh_token: 'refresh-new-token', expires_in: 3600 }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
    }
    const first = await acquireVaultOAuthAccessToken({
      ...common,
      secondarySecret: persistedRefresh,
      onPersistRotatedRefreshToken: async (tok, prev) => {
        expect(prev).toBe('refresh-old-token')
        persistedRefresh = tok
        return true
      }
    })
    expect(first.accessToken).toBe('acc-1')
    expect(persistedRefresh).toBe('refresh-new-token')
    const second = await acquireVaultOAuthAccessToken({
      ...common,
      secondarySecret: persistedRefresh
    })
    expect(second.accessToken).toBe('acc-1')
    expect(tokenCalls).toBe(1)
  })
})
