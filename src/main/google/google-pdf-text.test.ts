// Unit tests for packaged PDF.js CMap/standard font asset resolution (P0-10) & scanned/truncated PDF guards (P1-33).
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  buildPdfJsAssetCandidateRoots,
  pdfText,
  resolvePdfJsAssetPathsFromRoots
} from './google-pdf-text'

function buildMinimalPdf(pages: readonly string[]): Buffer {
  const objects: string[] = []
  const pageObjIds: number[] = []
  objects.push('<< /Type /Catalog /Pages 2 0 R >>')
  objects.push('')
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')

  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  for (const entry of pages) {
    const ops = entry ? `BT /F1 12 Tf 72 720 Td (${esc(entry)}) Tj ET` : ''
    const contentObjId = objects.length + 1
    objects.push(`<< /Length ${Buffer.byteLength(ops, 'latin1')} >>\nstream\n${ops}\nendstream`)
    const pageObjId = objects.length + 1
    pageObjIds.push(pageObjId)
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjId} 0 R >>`
    )
  }
  objects[1] = `<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>`

  const parts: string[] = ['%PDF-1.4\n']
  const offsets: number[] = [0]
  let cursor = Buffer.byteLength(parts[0]!, 'latin1')
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(cursor)
    const entry = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`
    parts.push(entry)
    cursor += Buffer.byteLength(entry, 'latin1')
  }
  const xrefOffset = cursor
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`]
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`)
  }
  parts.push(
    xrefLines.join(''),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  )
  return Buffer.from(parts.join(''), 'latin1')
}

describe('google-pdf-text v0.1.20 fixes (P0-10 & P1-33)', () => {
  it('[P0-10] resolves CMap & standard_fonts from packaged app.asar.unpacked when require.resolve fails', async () => {
    // Real paths of the platform under test: Windows-style ones mean nothing to node:path elsewhere.
    const install = resolve(process.platform === 'win32' ? 'C:/Program Files/Pelago' : '/opt/Pelago App')
    const resources = join(install, 'resources')
    const candidates = buildPdfJsAssetCandidateRoots({
      pkgDir: null,
      moduleUrl: pathToFileURL(join(resources, 'app.asar', 'out', 'main', 'index.js')).href,
      resourcesPath: resources,
      cwd: install
    })
    expect(candidates.some((c) => /app\.asar\.unpacked[\\/]out[\\/]renderer$/i.test(c))).toBe(true)

    const unpacked = join(resources, 'app.asar.unpacked', 'out', 'renderer')
    const existingDirs = new Set(
      [join(unpacked, 'cmaps'), join(unpacked, 'standard_fonts')].map((dir) => dir.toLowerCase())
    )
    const resolved = await resolvePdfJsAssetPathsFromRoots(candidates, async (dir) =>
      existingDirs.has(dir.toLowerCase())
    )
    expect(resolved.cMapUrl).toMatch(/app\.asar\.unpacked\/out\/renderer\/cmaps\/$/i)
    expect(resolved.standardFontDataUrl).toMatch(
      /app\.asar\.unpacked\/out\/renderer\/standard_fonts\/$/i
    )
  })

  it('[P1-33] rejects 0-char scanned/image-only PDFs with an actionable OCR error and marks byte truncation', async () => {
    const scannedPdf = buildMinimalPdf(['', ''])
    await expect(pdfText(scannedPdf)).rejects.toThrow(/no extractable text layer|scanned|OCR/i)

    const longPdf = buildMinimalPdf(
      Array.from({ length: 8 }, (_, idx) => `Page ${idx + 1} audit summary revenue line 2026.`)
    )
    const truncated = await pdfText(longPdf, { maxTextBytes: 260 })
    expect(truncated.truncated).toBe(true)
    expect(truncated.text.length).toBeGreaterThan(0)
  })
})
