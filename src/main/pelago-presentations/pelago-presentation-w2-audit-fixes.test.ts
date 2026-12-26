// Regression fences for W2-05 audit fixes (#336): workspace SVG XXE/SSRF validation, active render idle-timer bug, Vision QA graceful degrade, download SSRF/size guard, single OOXML compile & ptToHundredths(0).
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChildProcess } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PelagoPresentationSpec } from '../../shared/pelago-presentations/pelago-presentation-types'
import { buildTextBoxXml, ptToHundredths } from './pelago-pptx-xml-helpers'
import * as packageBuilder from './pelago-pptx-package-builder'
import { execDirectGeneratePresentation } from './pelago-presentation-direct-tools'
import { validateSafeSvgContent } from './pelago-presentation-lint-helpers'
import { compileAndVerifyPresentation } from './pelago-presentation-pipeline'
import { downloadVerifiedLibreOfficeArchive } from './pelago-presentation-renderer-install'
import {
  PELAGO_RENDERER_IDLE_CLEANUP_MS,
  renderPptxBufferToSlideImages,
  shutdownPresentationRenderers
} from './pelago-presentation-renderer-manager'
import { resolveSlideMediaAssets } from './pelago-presentation-sandbox-io'
import { runPresentationVisualQa } from './pelago-presentation-visual-qa'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeBaseSpec(media?: PelagoPresentationSpec['slides'][number]['media']): PelagoPresentationSpec {
  return {
    version: 1,
    revision: 1,
    title: 'Q3 Architecture Brief',
    author: 'Pelago',
    themeId: 'nebula-aura-light',
    aspectRatio: '16:9',
    design: {
      density: 'balanced',
      minTitleFontPt: 22,
      minBodyFontPt: 14,
      minContrastRatio: 4.5,
      maxBulletsPerSlide: 6,
      maxWordsPerSlide: 150,
      requireCitations: false
    },
    slides: [
      {
        id: 'slide-1',
        layout: 'summary',
        title: 'Grounded Overview',
        bullets: ['Clean architecture overview'],
        citations: [],
        ...(media ? { media } : {})
      }
    ]
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('W2-05 Audit Fixes: Grounded PPTX Security & Resilience', () => {
  it('[P0] rejects malicious workspace .svg files loaded via media.path AND blocks protocol-relative, XML entity, ftp/smb & xml-stylesheet bypasses', async () => {
    const evilPayloads = [
      '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>',
      '<?xml version="1.0"?><?xml-stylesheet type="text/xsl" href="https://evil.test/x.xsl"?><svg></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="//attacker.example/leak.png"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="&#x68;ttps://attacker.example/leak.png"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="&#102;ile:///etc/passwd"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="ftp://attacker.example/a.png"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="smb://attacker.example/share/a.png"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><style>rect{fill:url(//attacker.example/x)}</style></svg>'
    ]
    for (const payload of evilPayloads) {
      expect(validateSafeSvgContent(payload), payload).not.toBeNull()
    }

    const safeSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#6d28d9"/></svg>'
    expect(validateSafeSvgContent(safeSvg)).toBeNull()

    const wsDir = makeTempDir('pelago-pptx-svg-')
    writeFileSync(join(wsDir, 'evil.svg'), evilPayloads[0]!, 'utf8')
    writeFileSync(join(wsDir, 'safe.svg'), safeSvg, 'utf8')

    await expect(
      resolveSlideMediaAssets({
        spec: makeBaseSpec({ kind: 'svg', path: 'evil.svg', altText: 'evil' }),
        launchDirectory: wsDir
      })
    ).rejects.toThrow(/rejected/i)

    const toolRes = await execDirectGeneratePresentation(
      {
        output_path: 'deck.pptx',
        spec: makeBaseSpec({ kind: 'svg', path: 'evil.svg', altText: 'evil' }),
        strict_grounding: false,
        run_visual_qa: false
      },
      { sessionId: 'sess-svg', launchDirectory: wsDir, actsForOwner: true } as never
    )
    expect(toolRes.isError).toBe(true)
    expect(toolRes.text).toMatch(/rejected/i)

    const okAssets = await resolveSlideMediaAssets({
      spec: makeBaseSpec({ kind: 'svg', path: 'safe.svg', altText: 'safe' }),
      launchDirectory: wsDir
    })
    expect(okAssets.get('slide-1')?.extension).toBe('svg')
  })

  it('[P1] Vision QA degrades gracefully on malformed JSON or transient model error and still returns compiled .pptx', async () => {
    const fakeStore = {
      listProviders: async () => ({
        providers: [
          {
            id: 'p1',
            label: 'Vision Provider',
            enabled: true,
            authHeaderMode: 'bearer',
            keys: [{ id: 'k1', enabled: true }],
            models: [{ id: 'vision-1', supportsVision: true, tier: 'balanced' }]
          }
        ],
        routeGroups: []
      })
    }

    // 1. Malformed JSON from model
    const badJsonRes = await compileAndVerifyPresentation({
      rawSpec: makeBaseSpec(),
      isolateZipInWorker: false,
      runVisualQa: true,
      customRenderer: async () => ({
        ok: true,
        status: 'ready',
        rendererPath: 'mock',
        images: [{ slideNumber: 1, slideId: 'slide-1', mediaType: 'image/png', dataBase64: 'AAAA' }]
      }),
      visionQa: {
        modelFabricService: {
          store: fakeStore as never,
          completeIrText: async () => ({ providerId: 'p1', modelId: 'vision-1', text: 'NOT_JSON_AT_ALL' }) as never
        }
      }
    })
    expect(badJsonRes.ok).toBe(true)
    if (badJsonRes.ok) {
      expect(badJsonRes.compiled.buffer.byteLength).toBeGreaterThan(100)
      expect(badJsonRes.qaScorecard.status).toBe('degraded')
      expect(badJsonRes.qaScorecard.degradedReason).toContain('reviewer error')
    }

    // 2. Network / upstream throw from model
    const directQa = await runPresentationVisualQa({
      spec: makeBaseSpec(),
      images: [{ slideNumber: 1, slideId: 'slide-1', mediaType: 'image/png', dataBase64: 'AAAA' }],
      ctx: {
        modelFabricService: {
          store: fakeStore as never,
          completeIrText: async () => {
            throw new Error('HTTP 503 upstream timeout')
          }
        }
      }
    })
    expect(directQa.status).toBe('degraded')
    expect(directQa.degradedReason).toContain('503')
  })

  it('[P1] downloadVerifiedLibreOfficeArchive enforces host allowlist, redirect SSRF guard, and archive size cap', async () => {
    const dir = makeTempDir('pelago-lo-dl-')
    const dest = join(dir, 'libreoffice.bin')
    const payload = Buffer.from('verified-libreoffice-archive')
    const sha = createHash('sha256').update(payload).digest('hex')

    // 1. Non-allowlisted host rejected
    const badHost = await downloadVerifiedLibreOfficeArchive({
      spec: { version: '24.8', url: 'https://evil.example/lo.tar.gz', expectedSha256: sha, executableRelPath: 'soffice' },
      destinationPath: dest,
      allowDownload: true,
      fetchFn: vi.fn() as unknown as typeof fetch
    })
    expect(badHost.ok).toBe(false)
    if (!badHost.ok) { expect(badHost.error).toMatch(/allowlist/i) }

    // 2. Loopback/private IP rejected
    const ssrf = await downloadVerifiedLibreOfficeArchive({
      spec: { version: '24.8', url: 'https://127.0.0.1/lo.tar.gz', expectedSha256: sha, executableRelPath: 'soffice' },
      destinationPath: dest,
      allowDownload: true,
      fetchFn: vi.fn() as unknown as typeof fetch
    })
    expect(ssrf.ok).toBe(false)
    if (!ssrf.ok) { expect(ssrf.error).toMatch(/private|loopback/i) }

    // 3. Redirect from allowlisted host to evil/private host rejected
    const redirectFetch = vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://evil.example/pwn.tar.gz' } }))
    const badRedirect = await downloadVerifiedLibreOfficeArchive({
      spec: { version: '24.8', url: 'https://download.documentfoundation.org/lo.tar.gz', expectedSha256: sha, executableRelPath: 'soffice' },
      destinationPath: dest,
      allowDownload: true,
      fetchFn: redirectFetch as unknown as typeof fetch
    })
    expect(badRedirect.ok).toBe(false)
    if (!badRedirect.ok) { expect(badRedirect.error).toMatch(/allowlist/i) }

    // 4. Oversized payload rejected
    const bigFetch = vi.fn(async () => new Response(Buffer.alloc(2048, 1), { status: 200 }))
    const oversized = await downloadVerifiedLibreOfficeArchive({
      spec: { version: '24.8', url: 'https://download.documentfoundation.org/lo.tar.gz', expectedSha256: sha, executableRelPath: 'soffice' },
      destinationPath: dest,
      allowDownload: true,
      maxBytes: 512,
      fetchFn: bigFetch as unknown as typeof fetch
    })
    expect(oversized.ok).toBe(false)
    if (!oversized.ok) { expect(oversized.error).toMatch(/size/i) }

    // 5. Valid allowlisted archive succeeds
    const okFetch = vi.fn(async () => new Response(payload, { status: 200 }))
    const okRes = await downloadVerifiedLibreOfficeArchive({
      spec: { version: '24.8', url: 'https://download.documentfoundation.org/lo.tar.gz', expectedSha256: sha, executableRelPath: 'soffice' },
      destinationPath: dest,
      allowDownload: true,
      maxBytes: 1024,
      fetchFn: okFetch as unknown as typeof fetch
    })
    expect(okRes.ok).toBe(true)
  })

  it('[P2] eliminates double OOXML compile in execDirectGeneratePresentation AND preserves ptToHundredths(0) === 0', async () => {
    expect(ptToHundredths(0)).toBe(0)
    expect(ptToHundredths(12)).toBe(1200)
    const xml = buildTextBoxXml({
      shapeId: 10,
      name: 'ZeroSpace',
      rect: { x: 1, y: 1, w: 4, h: 1 },
      paragraphs: [{ text: 'Hello', fontSizePt: 14, fontFace: 'Arial', color: '111111', spaceAfterPt: 0 }]
    })
    expect(xml).toContain('<a:spcPts val="0"/>')
    expect(xml).toContain('sz="1400"')

    const wsDir = makeTempDir('pelago-pptx-single-')
    const compileSpy = vi.spyOn(packageBuilder, 'compilePresentationIsolated')
    const out = await execDirectGeneratePresentation(
      {
        output_path: 'single-compile.pptx',
        spec: makeBaseSpec(),
        strict_grounding: false,
        run_visual_qa: false
      },
      { sessionId: 'sess-single', launchDirectory: wsDir, actsForOwner: true } as never
    )
    expect(out.isError).toBe(false)
    expect(compileSpy).toHaveBeenCalledTimes(1)
  })

  it('[P1] 60s idle cleanup timer NEVER kills an active LibreOffice render running longer than 60s', async () => {
    const dir = makeTempDir('pelago-lo-idle-')
    const fakeSoffice = join(dir, process.platform === 'win32' ? 'soffice.exe' : 'soffice')
    writeFileSync(fakeSoffice, '#!/bin/sh\n', { mode: 0o755 })

    const fakeChild = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      exitCode: null as number | null,
      signalCode: null as NodeJS.Signals | null,
      kill: vi.fn((sig?: NodeJS.Signals) => {
        fakeChild.signalCode = sig ?? 'SIGTERM'
        return true
      })
    })
    let resolveSpawned!: () => void
    const spawned = new Promise<void>((r) => {
      resolveSpawned = r
    })
    const spawnFn = vi.fn(() => {
      resolveSpawned()
      return fakeChild as unknown as ChildProcess
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const renderPromise = renderPptxBufferToSlideImages({
        pptxBuffer: new Uint8Array([1, 2, 3]),
        slideIds: ['slide-1'],
        explicitRendererPath: fakeSoffice,
        timeoutMs: 90_000,
        spawnFn: spawnFn as never
      })

      await spawned
      expect(spawnFn).toHaveBeenCalledTimes(1)
      // Advance 70s (> 60s idle cleanup, < 90s render timeout): active child MUST NOT be killed!
      await vi.advanceTimersByTimeAsync(PELAGO_RENDERER_IDLE_CLEANUP_MS + 10_000)
      expect(fakeChild.kill).not.toHaveBeenCalled()

      // Cleanly close the fake child so promise settles.
      fakeChild.exitCode = 1
      fakeChild.emit('close', 1)
      const res = await renderPromise
      expect(res.ok).toBe(false)
    } finally {
      shutdownPresentationRenderers()
      vi.useRealTimers()
    }
  })
})
