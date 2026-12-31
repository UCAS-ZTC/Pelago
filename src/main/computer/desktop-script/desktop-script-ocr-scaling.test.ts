// Regression tests for D072:
// - Skip duplicate fallback OCR when snap.ocrUsed === true.
// - Pass coordinateScale = 1 / snap.screenshotScale when screenshotScale < 1.
// - Windows WinRT OCR PowerShell script respects $env:PELAGO_OCR_LANGUAGES.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as OcrVisualFallbackModule from '../../computer-use/ocr-visual-fallback'

const mocks = vi.hoisted(() => ({
  runWindowsWinRtOcrFromPngBuffer: vi.fn(),
  execFile: vi.fn()
}))

vi.mock('node:child_process', () => ({
  execFile: (...args: unknown[]) => mocks.execFile(...args)
}))

vi.mock('../../computer-use/ocr-visual-fallback', async (importOriginal) => {
  const actual = await importOriginal<typeof OcrVisualFallbackModule>()
  return {
    ...actual,
    runWindowsWinRtOcrFromPngBuffer: (...args: unknown[]) =>
      mocks.runWindowsWinRtOcrFromPngBuffer(...args)
  }
})

import { runWindowsWinRtOcrFromPngBuffer as realRunWinRtOcr } from '../../computer-use/windows-winrt-ocr-fallback'
import { maybeEnrichWindowsVisualRefs } from './desktop-script-isolated-host-pool'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('Windows WinRT OCR fallback deduplication, screenshotScale inverse, and language pack selection (D072)', () => {
  it('skips duplicate fallback OCR when snap.ocrUsed is already true', async () => {
    mocks.runWindowsWinRtOcrFromPngBuffer.mockResolvedValueOnce([
      { ref: 'v1', text: 'Duplicate', bounds: { x: 1, y: 1, width: 10, height: 10 }, confidence: 1 }
    ])
    const response = {
      ok: true,
      snapshot: {
        elements: [],
        visualRefs: [],
        ocrUsed: true,
        screenshotBase64: Buffer.from('fake-png').toString('base64')
      }
    }
    const out = await maybeEnrichWindowsVisualRefs('windows', response as never, {})
    expect(mocks.runWindowsWinRtOcrFromPngBuffer).not.toHaveBeenCalled()
    expect(out).toBe(response)
  })

  it('passes inverse coordinateScale (1 / screenshotScale) when screenshotScale < 1', async () => {
    mocks.runWindowsWinRtOcrFromPngBuffer.mockResolvedValueOnce([
      { ref: 'v1', text: 'Submit', bounds: { x: 200, y: 100, width: 80, height: 30 }, confidence: 1 }
    ])
    const response = {
      ok: true,
      snapshot: {
        elements: [],
        visualRefs: [],
        screenshotScale: 0.5,
        screenshotBase64: Buffer.from('fake-png').toString('base64')
      }
    }
    const out = await maybeEnrichWindowsVisualRefs('windows', response as never, {
      ocrLanguages: ['zh-Hans-CN', 'en-US']
    })
    expect(mocks.runWindowsWinRtOcrFromPngBuffer).toHaveBeenCalledWith(expect.any(Buffer), {
      languages: ['zh-Hans-CN', 'en-US'],
      coordinateScale: 2
    })
    expect(out.snapshot?.visualRefs).toHaveLength(1)
  })

  it('reads $env:PELAGO_OCR_LANGUAGES in the PowerShell WinRT OCR script', async () => {
    mocks.execFile.mockImplementation(
      (_cmd: string, _args: string[], _opts: unknown, cb: (err: null, out: { stdout: string }) => void) => {
        cb(null, { stdout: '[]' })
      }
    )

    await realRunWinRtOcr(Buffer.from('fake-png'), {
      platform: 'win32',
      languages: ['zh-Hans-CN', 'en-US']
    })

    expect(mocks.execFile).toHaveBeenCalledTimes(1)
    const [, psArgs] = mocks.execFile.mock.calls[0] as [string, string[]]
    const script = psArgs.at(-1) ?? ''
    expect(script).toContain('PELAGO_OCR_LANGUAGES')
    expect(script).toContain('TryCreateFromLanguage')
  })
})
