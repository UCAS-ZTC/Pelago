// Tests for 100 MB Office limits, strict 48 MB XML / 500x zip-bomb fences, raw ZIP passthrough, and large-file no-undo warnings.
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { PelagoPresentationSpecSchema } from '../../shared/pelago-presentations/pelago-presentation-schema'
import { capturePreMutationFileSnapshot } from '../bots/pelago-org/pelago-exec-snapshot-store'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import {
  PELAGO_OOXML_MAX_COMPRESSED_BYTES,
  PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES,
  PELAGO_OOXML_MAX_INFLATE_RATIO,
  PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES
} from '../pelago-grounding/pelago-ooxml-zip-limits'
import { buildOoxmlZipBuffer } from '../pelago-presentations/pelago-ooxml-zip-writer'
import { editPptxBytes, parseEditPresentationChanges } from '../pelago-presentations/pelago-pptx-editor'
import { compilePresentationToPptxBuffer } from '../pelago-presentations/pelago-pptx-package-builder'
import { execDirectEditPresentation } from '../pelago-presentations/pelago-pptx-edit-direct-tool'
import { buildDocxFromMarkdown } from './pelago-docx-writer'
import { editDocxBytes, parseEditDocumentChanges } from './pelago-docx-editor'
import { editXlsxWorkbook } from './pelago-xlsx-editor'
import { buildXlsxFromSheets } from './pelago-xlsx-writer'

/** Builds an incompressible random-noise payload with valid JPEG SOI/SOF0/EOI markers. */
function makeIncompressibleJpeg(targetBytes: number): Buffer {
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0x04, 0x00, 0x04, 0x00, 1, 1, 0x11, 0, 0xff, 0xda])
  const footer = Buffer.from([0xff, 0xd9])
  const bodyLen = Math.max(16, targetBytes - header.length - footer.length)
  return Buffer.concat([header, randomBytes(bodyLen), footer])
}

function appendMediaToZip(baseBytes: Uint8Array, mediaEntries: { path: string; data: Buffer }[]): Buffer {
  const zip = openOoxmlZipArchive(baseBytes, 'base.zip')
  const entries = zip.listEntries().map((p) => {
    const raw = zip.readRawEntry(p)!
    return {
      path: p,
      raw: { method: raw.method, crc32: raw.crc32, uncompressedSize: raw.uncompressedSize, compressedBytes: raw.compressedBytes }
    }
  })
  return buildOoxmlZipBuffer([...entries, ...mediaEntries.map((m) => ({ path: m.path, data: m.data, compress: false }))])
}

describe('large Office file limits & security fences', () => {
  it('raises compressed limit to 100 MB while keeping XML total 48 MB, single XML 16 MB, and 500x ratio strict', () => {
    expect(PELAGO_OOXML_MAX_COMPRESSED_BYTES).toBe(100 * 1024 * 1024)
    expect(PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES).toBe(48 * 1024 * 1024)
    expect(PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES).toBe(16 * 1024 * 1024)
    expect(PELAGO_OOXML_MAX_INFLATE_RATIO).toBe(500)

    // 1) Single XML entry > 16 MB (stored 1:1 so ratio does not mask the single-entry cap) is rejected.
    const xmlPad = 'A'.repeat(17 * 1024 * 1024)
    const bigSingleXmlZip = buildOoxmlZipBuffer([
      { path: 'word/document.xml', data: `<w:document>${xmlPad}</w:document>`, compress: false }
    ])
    const singleReader = openOoxmlZipArchive(bigSingleXmlZip, 'big-xml.docx')
    expect(() => singleReader.assertAllEntriesSafe()).toThrow(/exceeds 16777216 uncompressed bytes/i)
    expect(() => singleReader.readEntryBytes('word/document.xml')).toThrow(/exceeds 16777216 uncompressed bytes/i)

    // 2) Cumulative XML total > 48 MB (4 x 13 MB = 52 MB stored 1:1) is rejected.
    const xml13m = `<r>${'B'.repeat(13 * 1024 * 1024)}</r>`
    const bigTotalXmlZip = buildOoxmlZipBuffer([
      { path: 'ppt/slides/slide1.xml', data: xml13m, compress: false },
      { path: 'ppt/slides/slide2.xml', data: xml13m, compress: false },
      { path: 'ppt/slides/slide3.xml', data: xml13m, compress: false },
      { path: 'ppt/slides/slide4.xml', data: xml13m, compress: false }
    ])
    expect(() => openOoxmlZipArchive(bigTotalXmlZip, 'many-xml.pptx').assertAllEntriesSafe()).toThrow(
      /XML budget \(50331648 bytes\) exceeded/i
    )

    // 3) High-ratio zip bomb (>500x) on a binary media part is still rejected.
    const zeros = Buffer.alloc(6 * 1024 * 1024, 0)
    const compressedZeros = deflateRawSync(zeros)
    expect(zeros.byteLength / compressedZeros.byteLength).toBeGreaterThan(500)
    const bombZip = buildOoxmlZipBuffer([
      { path: 'ppt/media/bomb.jpg', data: zeros, compress: true }
    ])
    const bombReader = openOoxmlZipArchive(bombZip, 'bomb.pptx')
    expect(() => bombReader.assertAllEntriesSafe()).toThrow(/compression ratio/i)
    expect(() => bombReader.readEntryBytes('ppt/media/bomb.jpg')).toThrow(/compression ratio/i)
  })

  it('edits >10 MB docx, xlsx, and pptx files via raw ZIP passthrough keeping untouched binary media byte-identical', () => {
    const mediaA = makeIncompressibleJpeg(6 * 1024 * 1024)
    const mediaB = makeIncompressibleJpeg(6 * 1024 * 1024)

    // 1) >12 MB DOCX
    const baseDocx = buildDocxFromMarkdown('# Report\n\nOld text here.').bytes
    const bigDocx = appendMediaToZip(baseDocx, [
      { path: 'word/media/photo1.jpg', data: mediaA },
      { path: 'word/media/photo2.jpg', data: mediaB }
    ])
    expect(bigDocx.byteLength).toBeGreaterThan(12 * 1024 * 1024)
    const editedDocx = editDocxBytes(bigDocx, parseEditDocumentChanges([{ replace: 'Old text', with: 'New text' }]))
    const docxZip = openOoxmlZipArchive(editedDocx.bytes, 'out.docx')
    expect(docxZip.readRawEntry('word/media/photo1.jpg')!.method).toBe(0)
    expect(Buffer.compare(docxZip.readEntryBytes('word/media/photo1.jpg')!, mediaA)).toBe(0)
    expect(Buffer.compare(docxZip.readEntryBytes('word/media/photo2.jpg')!, mediaB)).toBe(0)

    // 2) >12 MB XLSX
    const baseXlsx = buildXlsxFromSheets([{ name: 'Sheet1', rows: [['Item', 'Qty'], ['A', 10]] }]).bytes
    const bigXlsx = appendMediaToZip(baseXlsx, [
      { path: 'xl/media/photo1.jpg', data: mediaA },
      { path: 'xl/media/photo2.jpg', data: mediaB }
    ])
    expect(bigXlsx.byteLength).toBeGreaterThan(12 * 1024 * 1024)
    const editedXlsx = editXlsxWorkbook(bigXlsx, [{ cell: 'B2', value: 42 }])
    const xlsxZip = openOoxmlZipArchive(editedXlsx.bytes, 'out.xlsx')
    expect(xlsxZip.readRawEntry('xl/media/photo1.jpg')!.method).toBe(0)
    expect(Buffer.compare(xlsxZip.readEntryBytes('xl/media/photo1.jpg')!, mediaA)).toBe(0)
    expect(Buffer.compare(xlsxZip.readEntryBytes('xl/media/photo2.jpg')!, mediaB)).toBe(0)

    // 3) >12 MB PPTX
    const spec = PelagoPresentationSpecSchema.parse({
      title: 'Big Deck',
      themeId: 'corporate-clean',
      design: { requireCitations: false },
      slides: [{ id: 's1', layout: 'cover', title: 'Old Title', citations: [] }]
    })
    const basePptx = compilePresentationToPptxBuffer(spec).buffer
    const bigPptx = appendMediaToZip(basePptx, [
      { path: 'ppt/media/photo1.jpg', data: mediaA },
      { path: 'ppt/media/photo2.jpg', data: mediaB }
    ])
    expect(bigPptx.byteLength).toBeGreaterThan(12 * 1024 * 1024)
    const editedPptx = editPptxBytes(bigPptx, parseEditPresentationChanges([{ slide: 1, set_title: 'New Title' }]))
    const pptxZip = openOoxmlZipArchive(editedPptx.bytes, 'out.pptx')
    expect(pptxZip.readRawEntry('ppt/media/photo1.jpg')!.method).toBe(0)
    expect(Buffer.compare(pptxZip.readEntryBytes('ppt/media/photo1.jpg')!, mediaA)).toBe(0)
    expect(Buffer.compare(pptxZip.readEntryBytes('ppt/media/photo2.jpg')!, mediaB)).toBe(0)
  })

  it('changes a deck with photos in place without a word about undo: it can be undone', async () => {
    const rawMsg = 'This file is too large to back up; changing it cannot be undone.'
    const dir = await mkdtemp(join(tmpdir(), 'pelago-big-edit-'))
    try {
      const spec = PelagoPresentationSpecSchema.parse({
        title: 'Over2MB',
        themeId: 'corporate-clean',
        design: { requireCitations: false },
        slides: [{ id: 's1', layout: 'cover', title: 'Before', citations: [] }]
      })
      const over2Mb = appendMediaToZip(compilePresentationToPptxBuffer(spec).buffer, [
        { path: 'ppt/media/big.jpg', data: makeIncompressibleJpeg(2.5 * 1024 * 1024) }
      ])
      await writeFile(join(dir, 'deck.pptx'), over2Mb)
      const out = await execDirectEditPresentation(
        { path: 'deck.pptx', changes: [{ slide: 1, set_title: 'After' }] },
        { sessionId: 'test', launchDirectory: dir }
      )
      expect(out.isError).toBe(false)
      expect(out.text).not.toContain(rawMsg)
      const saved = await capturePreMutationFileSnapshot({
        absPath: join(dir, 'deck.pptx'),
        displayPath: 'deck.pptx',
        zoneKind: 'bot_workspace'
      })
      expect(saved.blobId).toBeTruthy()
      expect(saved.irreversible).toBeFalsy()

      const copyOut = await execDirectEditPresentation(
        { path: 'deck.pptx', save_as: 'copy.pptx', changes: [{ slide: 1, set_title: 'Copy' }] },
        { sessionId: 'test', launchDirectory: dir }
      )
      expect(copyOut.isError).toBe(false)
      expect(copyOut.text).not.toContain(rawMsg)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
