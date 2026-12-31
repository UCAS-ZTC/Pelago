// Regression test for D073:
// readDrive must surface PDF text truncation from pdfTextViaWorker instead of silently returning
// truncated content as if the full PDF had been read.
import { describe, expect, it, vi } from 'vitest'

vi.mock('./google-pdf-text-client', () => ({
  pdfTextViaWorker: vi.fn(async () => ({
    text: 'Page 1 extracted text',
    pages: 150,
    pageLineRanges: [{ page: 1, startLine: 1, endLine: 1 }],
    truncated: true,
    pageCharCounts: [{ page: 1, chars: 21 }]
  }))
}))

import { readDrive } from './google-drive-read'

describe('readDrive surfaces truncated PDF text explicitly (D073)', () => {
  it('marks source as truncated and appends a visible truncation notice when pdfTextViaWorker truncates', async () => {
    const fileId = '1AbCdEfGhIjKlMnOpQrStUvWx'
    const api = {
      email: 'owner@example.com',
      find: vi.fn(async (_service: string, _url: string, parse: (data: unknown) => unknown) =>
        parse({
          id: fileId,
          name: 'annual-report.pdf',
          mimeType: 'application/pdf',
          modifiedTime: '2026-12-30T00:00:00Z'
        })
      ),
      bytes: vi.fn(async () => new Uint8Array([0x25, 0x50, 0x44, 0x46]))
    }

    const view = await readDrive(api as never, { ref: fileId })
    expect(view.source).toMatch(/truncated/i)
    expect(view.text).toContain('Page 1 extracted text')
    expect(view.text).toMatch(/truncated|--download/i)
  })
})
