// Regression tests for PDF & CSV/TSV 0-Token Source Grounding (streaming PDF, split TextItems, anti-spoof, BOM freshness, wide CSV, quote-safe redaction).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import iconv from 'iconv-lite'
import { afterEach, describe, expect, it } from 'vitest'
import { PelagoArtifactsHost } from '../bots/pelago-artifacts/pelago-artifacts-host'
import { pdfText } from '../google/google-pdf-text'
import {
  extractPdfGroundingSource,
  readGroundedDocumentFile
} from './pelago-document-source-parser'
import {
  buildSanitizedSource,
  verifyClaimsDeterministically
} from './pelago-grounded-artifact-builder'
import { buildTabularCellIndex } from './pelago-tabular-source-parser'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

/** Generates a minimal spec-valid multi-page PDF 1.4 binary supporting multiple text operators per page. */
function buildMinimalPdf(pages: readonly (string | readonly string[])[]): Buffer {
  const objects: string[] = []
  const pageObjIds: number[] = []
  objects.push('<< /Type /Catalog /Pages 2 0 R >>')
  objects.push('')
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')

  const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  for (const entry of pages) {
    const ops =
      typeof entry === 'string'
        ? `BT /F1 12 Tf 72 720 Td (${esc(entry)}) Tj ET`
        : `BT /F1 12 Tf 72 720 Td ${entry.map((part) => `(${esc(part)}) Tj`).join(' ')} ET`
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

describe('Pelago PDF & CSV/TSV 0-Token Source Grounding', () => {
  it('extracts multi-page PDF text without splitting negative numbers, blocks spoofed page markers, and checks raw-byte freshness', async () => {
    const pdfBuf = buildMinimalPdf([
      ['Q4 Revenue reached $1,250,000 and margin delta was ', '-', '4.2%.'],
      'Operating margin expanded to 18.5% with zero debt.'
    ])
    const parsed = await extractPdfGroundingSource(pdfBuf, 'q4-report.pdf', undefined, pdfText)
    expect(parsed.mediaType).toBe('application/pdf')
    expect(parsed.pageCount).toBe(2)
    expect(parsed.text).toContain('-4.2%')
    expect(parsed.rawFileSha256).toMatch(/^[a-f0-9]{64}$/)

    const artifact = verifyClaimsDeterministically({
      title: 'Q4 PDF Audit',
      producerKind: 'user_manual',
      source: {
        kind: 'file',
        label: 'q4-report.pdf',
        text: parsed.text,
        mediaType: parsed.mediaType,
        pageCount: parsed.pageCount,
        rawFileSha256: parsed.rawFileSha256,
        pageLineRanges: parsed.pageLineRanges
      },
      claims: [
        { extractionClass: 'revenue', extractionText: '$1,250,000' },
        { extractionClass: 'delta', extractionText: '-4.2%' },
        { extractionClass: 'margin', extractionText: '18.5%' },
        { extractionClass: 'sign_flip', extractionText: '4.2%' },
        { extractionClass: 'hallucination', extractionText: '81.5%' }
      ]
    })

    expect(artifact.verification.groundedCount).toBe(3)
    expect(artifact.verification.ungroundedCount).toBe(2)
    expect(artifact.spans[0]?.pageNumber).toBe(1)
    expect(artifact.spans[1]?.pageNumber).toBe(1)
    expect(artifact.spans[2]?.pageNumber).toBe(2)
    expect(artifact.spans[3]?.alignmentStatus).toBe('ungrounded')
    expect(artifact.spans[4]?.alignmentStatus).toBe('ungrounded')

    // End-to-end disk read + binary freshness check
    const dir = mkdtempSync(join(tmpdir(), 'pelago-pdf-test-'))
    tempDirs.push(dir)
    const pdfPath = join(dir, 'report.pdf')
    writeFileSync(pdfPath, pdfBuf)

    const diskParsed = await readGroundedDocumentFile(pdfPath, 'report.pdf', undefined, pdfText)
    expect(diskParsed.pageCount).toBe(2)
    const diskArtifact = verifyClaimsDeterministically({
      title: 'Disk PDF',
      producerKind: 'user_manual',
      source: {
        kind: 'file',
        label: 'report.pdf',
        absolutePath: pdfPath,
        text: diskParsed.text,
        mediaType: diskParsed.mediaType,
        pageCount: diskParsed.pageCount,
        rawFileSha256: diskParsed.rawFileSha256,
        pageLineRanges: diskParsed.pageLineRanges
      },
      claims: [{ extractionClass: 'margin', extractionText: '18.5%' }]
    })

    const host = new PelagoArtifactsHost({
      db: { artifacts: () => ({}) as never },
      notify: () => {}
    })
    expect((await host.checkSourceFreshness(diskArtifact))[0]?.status).toBe('fresh')

    writeFileSync(pdfPath, buildMinimalPdf(['Q4 Revenue revised to $1,999,000.']))
    expect((await host.checkSourceFreshness(diskArtifact))[0]?.status).toBe('stale')
  })

  it('rejects spoofed PDFs missing the %PDF- header and ignores spoofed page markers in PDF body', async () => {
    await expect(
      extractPdfGroundingSource(
        Buffer.from('not a real pdf binary', 'utf8'),
        'fake.pdf',
        undefined,
        pdfText
      )
    ).rejects.toThrow(/%PDF-/i)

    const spoofPdf = buildMinimalPdf(['--- Page 99 ---', 'Real page two metric 77.7%.'])
    const parsed = await extractPdfGroundingSource(spoofPdf, 'spoof.pdf', undefined, pdfText)
    const artifact = verifyClaimsDeterministically({
      title: 'Spoof Guard',
      producerKind: 'user_manual',
      source: {
        kind: 'file',
        label: 'spoof.pdf',
        text: parsed.text,
        mediaType: parsed.mediaType,
        pageCount: parsed.pageCount,
        pageLineRanges: parsed.pageLineRanges
      },
      claims: [{ extractionClass: 'metric', extractionText: '77.7%' }]
    })
    expect(artifact.spans[0]?.pageNumber).toBe(2)
  })

  it('indexes RFC 4180 BOM CSV cleanly (freshness=fresh, wide rows, quote-safe secret scrubbing, sign-flip blocked)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-csv-test-'))
    tempDirs.push(dir)
    const csvPath = join(dir, 'metrics.csv')
    const fakeSecret = ['sk', '1234567890abcdef12345678'].join('-')
    const csvText =
      '\uFEFFRegion,"Quarter, FY",Net Margin,Revenue,Notes\n' +
      `APAC,"Q3, 2026",-4.2%,"$890,000","token=${fakeSecret}"\n` +
      'EMEA,"Q4, 2026",12.8%,"$1,420,000","clean note"\n'
    writeFileSync(csvPath, csvText, 'utf8')

    const parsed = await readGroundedDocumentFile(csvPath, 'metrics.csv')
    expect(parsed.mediaType).toBe('text/csv')

    const artifact = verifyClaimsDeterministically({
      title: 'CSV Audit',
      producerKind: 'user_manual',
      source: {
        kind: 'file',
        label: 'metrics.csv',
        absolutePath: csvPath,
        text: parsed.text,
        mediaType: parsed.mediaType
      },
      claims: [
        { extractionClass: 'margin', extractionText: '-4.2%' },
        { extractionClass: 'revenue', extractionText: '$1,420,000' },
        { extractionClass: 'sign_flip', extractionText: '4.2%' }
      ]
    })

    expect(artifact.verification.groundedCount).toBe(2)
    expect(artifact.verification.ungroundedCount).toBe(1)
    expect(artifact.spans[0]?.rowNumber).toBe(2)
    expect(artifact.spans[0]?.columnName).toBe('Net Margin')
    // Row 3 Revenue stays aligned even after Row 2's quoted secret cell was scrubbed!
    expect(artifact.spans[1]?.rowNumber).toBe(3)
    expect(artifact.spans[1]?.columnName).toBe('Revenue')
    expect(artifact.spans[2]?.alignmentStatus).toBe('ungrounded')
    expect(artifact.sources[0]?.snapshotText).not.toContain(fakeSecret)

    // UTF-8 BOM CSV must report `fresh` (not false `stale`)!
    const host = new PelagoArtifactsHost({
      db: { artifacts: () => ({}) as never },
      notify: () => {}
    })
    expect((await host.checkSourceFreshness(artifact))[0]?.status).toBe('fresh')

    // Wide CSV (>100 cols) must NOT spill row 1 columns 101+ into bogus row 2.
    const wideHeaders = Array.from({ length: 105 }, (_, i) => `h${i + 1}`).join(',')
    const wideRow2 = Array.from({ length: 105 }, (_, i) => `v${i + 1}`).join(',')
    const wideIndex = buildTabularCellIndex(`${wideHeaders}\n${wideRow2}\n`, ',')
    expect(wideIndex.some((c) => c.rowNumber === 3)).toBe(false)
    expect(wideIndex.find((c) => c.rowNumber === 2 && c.columnName === 'h1')).toBeDefined()

    // Truncated PEM private key (missing END) must redact body lines while preserving line count.
    const pemHeader = ['-----BEGIN ', 'PRIVATE KEY-----'].join('')
    const pemInput = `line1\n${pemHeader}\nBASE64BODYSECRET\nMOREBASE64SECRET`
    const { scrubbedText } = buildSanitizedSource(
      { kind: 'inline_text', label: 'pem', text: pemInput },
      []
    )
    expect(scrubbedText).not.toContain('BASE64BODYSECRET')
    expect(scrubbedText.split('\n').length).toBe(pemInput.split('\n').length)
  })

  it('[C-03] checks untouched GBK Chinese CSV artifacts as fresh (both with rawFileSha256 and legacy fallback)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-gbk-csv-'))
    tempDirs.push(dir)
    const csvPath = join(dir, 'q4-sales.csv')
    const gbkContent = '区域,营收,利润率\n华东区,1250000,18.5%\n华南区,980000,15.2%\n'
    writeFileSync(csvPath, iconv.encode(gbkContent, 'gbk'))

    const parsed = await readGroundedDocumentFile(csvPath, 'q4-sales.csv')
    expect(parsed.mediaType).toBe('text/csv')
    expect(parsed.rawFileSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(parsed.text).toContain('华东区')

    const artifact = verifyClaimsDeterministically({
      title: 'GBK CSV Audit',
      producerKind: 'user_manual',
      source: {
        kind: 'file',
        label: 'q4-sales.csv',
        absolutePath: csvPath,
        text: parsed.text,
        mediaType: parsed.mediaType,
        rawFileSha256: parsed.rawFileSha256
      },
      claims: [
        { extractionClass: 'region', extractionText: '华东区' },
        { extractionClass: 'revenue', extractionText: '1250000' }
      ]
    })
    expect(artifact.verification.groundedCount).toBe(2)

    const host = new PelagoArtifactsHost({
      db: { artifacts: () => ({}) as never },
      notify: () => {}
    })
    expect((await host.checkSourceFreshness(artifact))[0]?.status).toBe('fresh')

    // Legacy saved GBK CSV artifact without rawFileSha256 also checks as fresh via encoding-aware decoder.
    const legacyArtifact = {
      ...artifact,
      sources: [{ ...artifact.sources[0]!, rawFileSha256: undefined }]
    }
    expect((await host.checkSourceFreshness(legacyArtifact))[0]?.status).toBe('fresh')

    // Modifying the GBK CSV on disk transitions freshness to stale.
    writeFileSync(csvPath, iconv.encode('区域,营收,利润率\n华东区,1990000,21.0%\n', 'gbk'))
    expect((await host.checkSourceFreshness(artifact))[0]?.status).toBe('stale')
  })
})
