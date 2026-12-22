// Comprehensive unit tests for Wave 1 R1-2: Scanned PDF Vision OCR fallback, Long-Document Indexing, and Legacy Office guidance.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import { describe, expect, it, vi } from 'vitest'
import { detectLegacyOfficeFormat, formatLegacyOfficeConversionHint } from '../../shared/ztc-bots/pelago-legacy-office'
import { pdfText } from '../google/google-pdf-text'

vi.mock('../google/google-pdf-text-client', () => ({
  pdfTextViaWorker: (data: Uint8Array, opts?: Parameters<typeof pdfText>[1]) => pdfText(data, opts)
}))
vi.mock('../bots/pelago-model-routing/pelago-model-registry-store', () => ({
  readModelCatalogOverrides: vi.fn(async () => []),
  readCompanyModelPolicy: vi.fn(async () => null)
}))
import { classifyAndValidateAttachmentBytes } from '../im-bridge/im-bridge-attachments'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import { decodeDirectTextBuffer } from '../pelago-direct/pelago-direct-file-io'
import { execDirectExtractGrounded } from '../pelago-direct/pelago-direct-extract-tool'
import { execDirectReadFile } from '../pelago-direct/pelago-direct-read-doc'
import type { DirectToolRunContext } from '../pelago-direct/pelago-direct-tool-runner'
import { guardedWebFetch } from '../pelago-direct/pelago-direct-web-fetch-client'
import {
  extractDocxGroundingSource,
  extractPdfGroundingSource,
  extractPptxGroundingSource,
  extractXlsxGroundingSource
} from './pelago-document-source-parser'
import {
  detectScannedPdfPageNumbers,
  resolveVisionOcrCandidates,
  type PdfVisionOcrContext
} from './pelago-pdf-vision-ocr'

const enc = (s: string): Uint8Array => Buffer.from(s, 'utf8')

/** Builds a valid minimal multi-page PDF where each entry in `pageTexts` is either text or `null` (pure image/blank scan). */
function buildMinimalPdf(pageTexts: readonly (string | null)[]): Uint8Array {
  const objects: string[] = []
  const addObj = (body: string): number => {
    objects.push(body)
    return objects.length
  }
  const catalogId = addObj('')
  const pagesId = addObj('')
  const fontId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  const pageIds: number[] = []

  for (const text of pageTexts) {
    let contentStream = 'q 100 0 0 40 50 700 cm 0.9 0.9 0.9 rg 0 0 1 1 re f Q'
    if (text !== null) {
      const lines = text.split('\n')
      const ops = ['BT /F1 10 Tf 40 750 Td 13 TL']
      for (const line of lines) {
        const safe = line.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
        ops.push(`(${safe}) Tj T*`)
      }
      ops.push('ET')
      contentStream = ops.join('\n')
    }
    const contentId = addObj(`<< /Length ${Buffer.byteLength(contentStream, 'latin1')} >>\nstream\n${contentStream}\nendstream`)
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`
    )
    pageIds.push(pageId)
  }
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`

  let pdf = '%PDF-1.4\n'
  const offsets: number[] = [0]
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'))
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`
  }
  const xrefOffset = Buffer.byteLength(pdf, 'latin1')
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

function buildMultiSheetXlsx(): Uint8Array {
  const wb = `<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Summary" sheetId="1" r:id="rId1"/>
    <sheet name="Q4_Revenue" sheetId="2" r:id="rId2"/>
    <sheet name="Risks" sheetId="3" r:id="rId3"/>
  </sheets>
</workbook>`
  const rels = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
</Relationships>`
  const sheet1 = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>Metric</t></is></c><c r="B1" t="inlineStr"><is><t>Value</t></is></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>ARR</t></is></c><c r="B2"><v>1280000</v></c></row>
  </sheetData></worksheet>`
  const sheet2 = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>Region</t></is></c><c r="B1" t="inlineStr"><is><t>RevenueUSD</t></is></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>APAC</t></is></c><c r="B2"><v>640000</v></c></row>
    <row r="3"><c r="A3" t="inlineStr"><is><t>EMEA</t></is></c><c r="B3"><v>420000</v></c></row>
  </sheetData></worksheet>`
  const sheet3 = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>Risk</t></is></c><c r="B1" t="inlineStr"><is><t>Severity</t></is></c></row>
    <row r="2"><c r="A2" t="inlineStr"><is><t>FX Volatility</t></is></c><c r="B2" t="inlineStr"><is><t>Medium</t></is></c></row>
  </sheetData></worksheet>`
  return zipSync({
    '[Content_Types].xml': enc('<Types/>'),
    'xl/workbook.xml': enc(wb),
    'xl/_rels/workbook.xml.rels': enc(rels),
    'xl/worksheets/sheet1.xml': enc(sheet1),
    'xl/worksheets/sheet2.xml': enc(sheet2),
    'xl/worksheets/sheet3.xml': enc(sheet3)
  })
}

function buildMultiHeadingDocx(): Uint8Array {
  const doc = `<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
  <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>1. Executive Summary</w:t></w:r></w:p>
  <w:p><w:r><w:t>Annual revenue reached $12.4M with 98.2% retention.</w:t></w:r></w:p>
  <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>1.1 Margin Breakdown</w:t></w:r></w:p>
  <w:p><w:r><w:t>Gross margin expanded to 74.5% in Q4.</w:t></w:r></w:p>
</w:body></w:document>`
  return zipSync({ '[Content_Types].xml': enc('<Types/>'), 'word/document.xml': enc(doc) })
}

function buildMultiSlidePptx(): Uint8Array {
  const pres = `<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
    <p:sldIdLst>
      <p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/><p:sldId id="258" r:id="rId3"/>
    </p:sldIdLst></p:presentation>`
  const rels = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
    <Relationship Id="rId1" Target="slides/slide1.xml"/>
    <Relationship Id="rId2" Target="slides/slide2.xml"/>
    <Relationship Id="rId3" Target="slides/slide3.xml"/>
  </Relationships>`
  const makeSlide = (title: string, body: string) =>
    `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
      <a:p><a:r><a:t>${title}</a:t></a:r></a:p><a:p><a:r><a:t>${body}</a:t></a:r></a:p></p:sld>`
  return zipSync({
    '[Content_Types].xml': enc('<Types/>'),
    'ppt/presentation.xml': enc(pres),
    'ppt/_rels/presentation.xml.rels': enc(rels),
    'ppt/slides/slide1.xml': enc(makeSlide('Cover: Q4 Board Deck', 'Confidential')),
    'ppt/slides/slide2.xml': enc(makeSlide('Financial Highlights', 'Operating margin 31.4%')),
    'ppt/slides/slide3.xml': enc(makeSlide('2027 Roadmap', 'Expand enterprise automation'))
  })
}

function makeFakeVisionModelFabric(
  handler: (
    meta: Parameters<ModelFabricRuntimeService['completeIrText']>[0],
    ir: Parameters<ModelFabricRuntimeService['completeIrText']>[1]
  ) => Promise<{ text: string; providerId: string; modelId: string }>
): Pick<ModelFabricRuntimeService, 'streamIr' | 'completeIrText' | 'store'> {
  return {
    streamIr: (() => { throw new Error('unused') }) as unknown as ModelFabricRuntimeService['streamIr'],
    completeIrText: (async (meta, ir) => {
      const res = await handler(meta, ir)
      return {
        text: res.text,
        providerId: res.providerId,
        modelId: res.modelId,
        usage: { inputTokens: 100, outputTokens: 40, cacheReadTokens: 0, cacheCreationTokens: 0 }
      }
    }) as ModelFabricRuntimeService['completeIrText'],
    store: {
      listProviders: async () => ({
        providers: [
          {
            id: 'deepseek',
            enabled: true,
            authHeaderMode: 'bearer',
            keys: [{ id: 'k1', enabled: true }],
            models: [{ id: 'deepseek-chat', enabled: true }]
          },
          {
            id: 'ztc-fuse',
            enabled: true,
            authHeaderMode: 'bearer',
            keys: [{ id: 'k2', enabled: true }],
            models: [{ id: 'group/gm', enabled: true, isRouteGroup: true }]
          },
          {
            id: 'google',
            enabled: true,
            authHeaderMode: 'bearer',
            keys: [{ id: 'k3', enabled: true }],
            models: [{ id: 'gemini-2.5-flash', enabled: true, specialties: ['vision', 'speed'] }]
          }
        ],
        routeGroups: []
      })
    } as unknown as ModelFabricRuntimeService['store']
  }
}

describe('Wave 1 R1-2: Scanned PDF Vision OCR, Long-Doc Indexing & Legacy Office Guidance', () => {
  describe('Pillar 1 & 2: Scanned PDF detection, Vision model ranking & OCR fallback', () => {
    it('detects image-only scanned PDFs, runs Vision OCR fallback with base64 images, and preserves page citations', async () => {
      const scannedPdf = buildMinimalPdf([null, null])
      const seenImages: { mediaType: string; pagePrompt: string }[] = []
      const fakeSvc = makeFakeVisionModelFabric(async (meta, ir) => {
        expect(meta.routingSource).toBe('pdf-vision-ocr')
        for (const part of ir.messages[0]?.parts ?? []) {
          if (part.kind === 'image' && part.data) {
            seenImages.push({ mediaType: part.mediaType, pagePrompt: part.data })
          }
        }
        return {
          providerId: meta.selection.providerId,
          modelId: meta.selection.modelId,
          text:
            '=== OCR_PAGE 1 ===\nVAT Invoice No. INV-2026-0881\nTotal Payable: RMB 48,600.00\nIssue Date: 2026-11-18\n' +
            '=== OCR_PAGE 2 ===\nAuthorized Stamp: Pelago Finance Department\nPayment Terms: Net 30 Days'
        }
      })

      const visionOcr: PdfVisionOcrContext = {
        modelFabricService: fakeSvc,
        activeSelection: { providerId: 'ztc-fuse', modelId: 'group/gm' },
        botId: 'bot-fin',
        sessionId: 'sess-ocr-1',
        rasterizer: async (req) => ({
          ok: true,
          totalPages: 2,
          pages: req.pageNumbers.map((pageNumber) => ({
            pageNumber,
            mediaType: 'image/jpeg',
            dataBase64: Buffer.from(`fake-jpeg-p${pageNumber}`).toString('base64'),
            width: 1200,
            height: 1600
          }))
        })
      }

      const parsed = await extractPdfGroundingSource(
        scannedPdf,
        'scanned-invoice.pdf',
        512 * 1024,
        (data, opts) => pdfText(data, opts),
        { includeDocumentMap: true, visionOcr }
      )

      expect(parsed.extractionMethod).toBe('vision_ocr')
      expect(parsed.ocrModel).toBe('ztc-fuse/group/gm')
      expect(parsed.ocrPages).toEqual([1, 2])
      expect(seenImages).toHaveLength(2)
      expect(parsed.text).toContain('INV-2026-0881')
      expect(parsed.text).toContain('RMB 48,600.00')
      expect(parsed.text).toContain('--- Page 2 ---')
      expect(parsed.pageLineRanges).toHaveLength(2)
      expect(parsed.documentMap).toContain('Vision OCR')
    })

    it('runs Vision OCR ONLY on scanned pages inside a mixed text+scan PDF', async () => {
      const mixedPdf = buildMinimalPdf([
        'Page 1 native text layer with sufficient characters to avoid unnecessary OCR.',
        null
      ])
      const rasterizedPages: number[] = []
      const fakeSvc = makeFakeVisionModelFabric(async (meta) => ({
        providerId: meta.selection.providerId,
        modelId: meta.selection.modelId,
        text: '=== OCR_PAGE 2 ===\nScanned Exhibit B: Deposit Amount $9,250.00'
      }))

      const parsed = await extractPdfGroundingSource(
        mixedPdf,
        'mixed-contract.pdf',
        512 * 1024,
        (data, opts) => pdfText(data, opts),
        {
          includeDocumentMap: true,
          visionOcr: {
            modelFabricService: fakeSvc,
            rasterizer: async (req) => {
              rasterizedPages.push(...req.pageNumbers)
              return {
                ok: true,
                totalPages: 2,
                pages: req.pageNumbers.map((n) => ({
                  pageNumber: n,
                  mediaType: 'image/jpeg',
                  dataBase64: Buffer.from('img').toString('base64'),
                  width: 800,
                  height: 1000
                }))
              }
            }
          }
        }
      )

      expect(rasterizedPages).toEqual([2])
      expect(parsed.extractionMethod).toBe('mixed')
      expect(parsed.ocrPages).toEqual([2])
      expect(parsed.text).toContain('Page 1 native text layer')
      expect(parsed.text).toContain('Deposit Amount $9,250.00')
    })

    it('skips text-only models in resolveVisionOcrCandidates and fails over when first candidate rejects images', async () => {
      const calls: string[] = []
      const fakeSvc = makeFakeVisionModelFabric(async (meta) => {
        calls.push(`${meta.selection.providerId}/${meta.selection.modelId}`)
        if (meta.selection.providerId === 'ztc-fuse') {
          throw new Error('HTTP 400: model does not support image input')
        }
        return {
          providerId: meta.selection.providerId,
          modelId: meta.selection.modelId,
          text: '=== OCR_PAGE 1 ===\nRecovered via fallback vision model'
        }
      })

      const candidates = await resolveVisionOcrCandidates({
        modelFabricService: fakeSvc,
        activeSelection: { providerId: 'deepseek', modelId: 'deepseek-chat' }
      })
      expect(candidates.some((c) => c.selection.modelId === 'deepseek-chat')).toBe(false)
      expect(candidates[0]?.label).toBe('google/gemini-2.5-flash')

      const scannedPdf = buildMinimalPdf([null])
      const parsed = await extractPdfGroundingSource(
        scannedPdf,
        'failover.pdf',
        512 * 1024,
        (data, opts) => pdfText(data, opts),
        {
          visionOcr: {
            modelFabricService: fakeSvc,
            activeSelection: { providerId: 'ztc-fuse', modelId: 'group/gm' },
            rasterizer: async () => ({
              ok: true,
              totalPages: 1,
              pages: [{ pageNumber: 1, mediaType: 'image/jpeg', dataBase64: 'YWJj', width: 800, height: 1000 }]
            })
          }
        }
      )
      expect(calls).toEqual(['ztc-fuse/group/gm', 'google/gemini-2.5-flash'])
      expect(parsed.ocrModel).toBe('google/gemini-2.5-flash')
      expect(parsed.text).toContain('Recovered via fallback vision model')
    })

    it('respects budget lock and detects sparse noise pages (<25 non-ws chars) as scanned', async () => {
      expect(detectScannedPdfPageNumbers([{ page: 1, chars: 3 }, { page: 2, chars: 120 }], 2)).toEqual([1])
      const scannedPdf = buildMinimalPdf([null])
      const fakeSvc = makeFakeVisionModelFabric(async () => {
        throw new Error('should not be called when budget is locked')
      })
      await expect(
        extractPdfGroundingSource(scannedPdf, 'locked.pdf', 512 * 1024, (d, o) => pdfText(d, o), {
          visionOcr: {
            modelFabricService: fakeSvc,
            checkBudgetHardLocked: () => 'Monthly cap reached'
          }
        })
      ).rejects.toThrow(/budget is locked/i)
    })

    it('propagates Vision OCR provenance metadata into VerifiedArtifact via extract_grounded', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'pelago-r1-2-ocr-'))
      try {
        const pdfPath = join(dir, 'scan-receipt.pdf')
        writeFileSync(pdfPath, buildMinimalPdf([null]))
        const { setHostPdfPageRasterizer } = await import('./pelago-pdf-rasterizer')
        setHostPdfPageRasterizer(async () => ({
          ok: true,
          totalPages: 1,
          pages: [{ pageNumber: 1, mediaType: 'image/jpeg', dataBase64: 'YWJj', width: 800, height: 1000 }]
        }))
        try {
          const savedArtifacts: Parameters<NonNullable<DirectToolRunContext['saveVerifiedArtifact']>>[0][] = []
          const fakeSvc = makeFakeVisionModelFabric(async (meta) => ({
            providerId: meta.selection.providerId,
            modelId: meta.selection.modelId,
            text: '=== OCR_PAGE 1 ===\nInvoice Total: CNY 18,450.00\nVendor: Pelago Cloud Ltd.'
          }))
          const out = await execDirectExtractGrounded(
            {
              file_path: 'scan-receipt.pdf',
              title: 'Scanned Receipt Check',
              claims: [
                { extractionClass: 'amount', extractionText: 'Invoice Total: CNY 18,450.00' },
                { extractionClass: 'amount', extractionText: 'Invoice Total: CNY 99,999.00' }
              ]
            },
            {
              launchDirectory: dir,
              sessionId: 'sess-ground-ocr',
              botId: 'bot-fin',
              activeSelection: { providerId: 'ztc-fuse', modelId: 'group/gm' },
              modelFabricService: fakeSvc,
              saveVerifiedArtifact: async (a) => {
                savedArtifacts.push(a)
                return a
              }
            }
          )
          expect(out.isError).toBe(false)
          const parsedOut = JSON.parse(out.text) as {
            extractionMethod?: string
            ocrModel?: string
            verification: { verdict: string; groundedCount: number; ungroundedCount: number }
            spans: { pageNumber?: number; alignmentStatus: string }[]
          }
          expect(parsedOut.extractionMethod).toBe('vision_ocr')
          expect(parsedOut.ocrModel).toBe('ztc-fuse/group/gm')
          expect(parsedOut.verification).toMatchObject({ verdict: 'partial', groundedCount: 1, ungroundedCount: 1 })
          expect(parsedOut.spans[0]?.pageNumber).toBe(1)
          const savedArtifact = savedArtifacts[0]
          expect(savedArtifact?.sources[0]?.extractionMethod).toBe('vision_ocr')
          expect(savedArtifact?.metadata?.extractionMethod).toBe('vision_ocr')
        } finally {
          setHostPdfPageRasterizer(null)
        }
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  })

  describe('Pillar 3: Long-document structured Document Map & targeted pagination', () => {
    it('supports targeted PDF start_page/end_page slicing with real page numbers and Document Map', async () => {
      const pdf = buildMinimalPdf([
        'Page 1 Cover Overview of Annual Engineering Report',
        'Page 2 Architecture Principles and Design Goals',
        'Page 3 Database Benchmarks and Latency Findings',
        'Page 4 Security Model and Zero-Trust Boundaries',
        'Page 5 Appendix Metrics Summary 2026'
      ])
      const sliced = await extractPdfGroundingSource(pdf, 'annual.pdf', 512 * 1024, (d, o) => pdfText(d, o), {
        startPage: 3,
        endPage: 4,
        includeDocumentMap: true
      })
      expect(sliced.pageCount).toBe(5)
      expect(sliced.text).toContain('--- Page 3 ---')
      expect(sliced.text).toContain('--- Page 4 ---')
      expect(sliced.text).not.toContain('--- Page 1 ---')
      expect(sliced.text).not.toContain('--- Page 5 ---')
      expect(sliced.documentMap).toContain('5 total page(s)')
      expect(sliced.documentMap).toContain('start_page')
    })

    it('emits full multi-sheet XLSX Document Map, filters by sheet_name, and reports missing sheet names', () => {
      const xlsx = buildMultiSheetXlsx()
      const full = extractXlsxGroundingSource(xlsx, 'finance.xlsx')
      expect(full.documentMap).toContain('3 worksheet(s)')
      expect(full.documentMap).toContain('"Summary"')
      expect(full.documentMap).toContain('"Q4_Revenue" (3 row(s) × 2 col(s))')
      expect(full.documentMap).toContain('Headers: Region, RevenueUSD')

      const q4 = extractXlsxGroundingSource(xlsx, 'finance.xlsx', 512 * 1024, { sheetName: 'Q4_Revenue' })
      expect(q4.text).toContain('=== Sheet: Q4_Revenue ===')
      expect(q4.text).toContain('APAC\t640000')
      expect(q4.text).not.toContain('FX Volatility')

      expect(() =>
        extractXlsxGroundingSource(xlsx, 'finance.xlsx', 512 * 1024, { sheetName: 'DoesNotExist' })
      ).toThrow(/Available sheets:.*"Q4_Revenue"/i)
    })

    it('extracts DOCX heading outline with 1-based line numbers and slices PPTX by slide range', () => {
      const docx = extractDocxGroundingSource(buildMultiHeadingDocx(), 'memo.docx')
      expect(docx.documentMap).toContain('[Document Map · DOCX]')
      expect(docx.documentMap).toContain('1. Executive Summary (L1)')
      expect(docx.documentMap).toContain('1.1 Margin Breakdown (L3)')

      const pptx = extractPptxGroundingSource(buildMultiSlidePptx(), 'board.pptx', 512 * 1024, {
        startSlide: 2,
        endSlide: 2
      })
      expect(pptx.pageCount).toBe(3)
      expect(pptx.text).toContain('--- Slide 2 ---')
      expect(pptx.text).toContain('Operating margin 31.4%')
      expect(pptx.text).not.toContain('2027 Roadmap')
      expect(pptx.documentMap).toContain('Slide 1: Cover: Q4 Board Deck')
      expect(pptx.documentMap).toContain('Slide 3: 2027 Roadmap')
    })

    it('read_file supports outline_only, sheet_name, and preserves full Document Map on oversized documents', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'pelago-r1-2-read-'))
      try {
        writeFileSync(join(dir, 'workbook.xlsx'), buildMultiSheetXlsx())
        const ctx: DirectToolRunContext = { launchDirectory: dir, sessionId: 'sess-read-1' }

        const outline = await execDirectReadFile({ path: 'workbook.xlsx', outline_only: true }, ctx)
        expect(outline.isError).toBe(false)
        expect(outline.text).toContain('[Document Map · XLSX]')
        expect(outline.text).toContain('"Q4_Revenue"')
        expect(outline.text).not.toContain('APAC\t640000')

        const sheetOnly = await execDirectReadFile({ path: 'workbook.xlsx', sheet_name: 'Risks' }, ctx)
        expect(sheetOnly.isError).toBe(false)
        expect(sheetOnly.text).toContain('FX Volatility')
        expect(sheetOnly.text).not.toContain('640000')

        // Oversized multi-page PDF (>24 KiB) keeps full Document Map at top + clean continuation hint.
        const longPages = Array.from({ length: 18 }, (_, i) =>
          [
            `Chapter ${i + 1}: Quarterly Operating Review`,
            ...Array.from(
              { length: 28 },
              (_, row) => `Row ${row + 1}: Revenue segment analysis and gross margin breakdown figure ${i + 1}.${row + 1}.`
            )
          ].join('\n')
        )
        writeFileSync(join(dir, 'big-report.pdf'), buildMinimalPdf(longPages))
        const firstRead = await execDirectReadFile({ path: 'big-report.pdf' }, ctx)
        expect(firstRead.isError).toBe(false)
        expect(firstRead.text).toContain('[Document Map · PDF]')
        expect(firstRead.text).toContain('18 total page(s)')
        expect(firstRead.text).toContain('omitted to stay within display budget')
        expect(Buffer.byteLength(firstRead.text, 'utf8')).toBeLessThan(24 * 1024)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })
  })

  describe('Pillar 4: Unified Legacy Office & WPS one-step conversion guidance', () => {
    it('detects .doc/.xls/.ppt/.wps/.et/.dps and OLE2 headers with clear bilingual hints across local, IM, and web', async () => {
      const ole2 = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x01])
      expect(detectLegacyOfficeFormat({ ext: '.wps' })?.modernExt).toBe('.docx')
      expect(detectLegacyOfficeFormat({ ext: '.et' })?.modernExt).toBe('.xlsx')
      expect(detectLegacyOfficeFormat({ ext: '.dps' })?.modernExt).toBe('.pptx')
      expect(formatLegacyOfficeConversionHint('contract.wps', detectLegacyOfficeFormat({ ext: '.wps' })!, 'zh')).toContain(
        '另存为 .docx 或 PDF'
      )

      expect(() => decodeDirectTextBuffer(ole2, '/tmp/budget.et', 'budget.et')).toThrow(
        /另存为 \.xlsx 或 PDF/
      )

      const imRes = classifyAndValidateAttachmentBytes({
        bytes: ole2,
        fileName: 'slides.dps',
        declaredKind: 'file'
      })
      expect(imRes.ok).toBe(false)
      if (!imRes.ok) {
        expect(imRes.reason).toContain('.pptx')
        expect(imRes.reason).toContain('另存为')
      }

      await expect(
        guardedWebFetch('https://docs.example.org/legacy/plan.wps', {
          domainPolicy: { allowedDomains: [], blockedDomains: [] },
          enforceDomainPolicy: true,
          allowBinaryDocuments: true,
          customTransport: async () =>
            new Response(ole2, { status: 200, headers: { 'content-type': 'application/octet-stream' } })
        })
      ).rejects.toThrow(/\.docx.*PDF/i)
    })
  })

  describe('Post-Audit Security & Correctness Regressions', () => {
    it('blocks trailing-space/dot/zero-width IM attachment bypasses even with %PDF- prefix', () => {
      const pdfPolyglot = Buffer.from('%PDF-1.4\n<script>alert(1)</script>', 'latin1')
      for (const badName of ['evil.exe ', 'evil.html.', 'evil.bat\u200b', 'contract.wps.']) {
        const res = classifyAndValidateAttachmentBytes({
          bytes: pdfPolyglot,
          fileName: badName,
          declaredKind: 'file'
        })
        expect(res.ok, `expected "${badName}" to be blocked`).toBe(false)
      }
      const renamedPdf = classifyAndValidateAttachmentBytes({
        bytes: pdfPolyglot,
        fileName: 'receipt.txt',
        declaredKind: 'file'
      })
      expect(renamedPdf.ok).toBe(true)
      if (renamedPdf.ok) {
        expect(renamedPdf.fileName.endsWith('.pdf')).toBe(true)
      }
    })

    it('allows HTML landing page at /report.doc while blocking Content-Disposition .wps and OLE2 bodies', async () => {
      const htmlPage = await guardedWebFetch('https://docs.example.org/download/report.doc', {
        domainPolicy: { allowedDomains: [], blockedDomains: [] },
        enforceDomainPolicy: true,
        allowBinaryDocuments: true,
        customTransport: async () =>
          new Response('<html><body><h1>Download Portal</h1></body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' }
          })
      })
      expect(htmlPage.bodyText).toContain('Download Portal')

      const ole2 = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x01])
      await expect(
        guardedWebFetch('https://docs.example.org/download?id=42', {
          domainPolicy: { allowedDomains: [], blockedDomains: [] },
          enforceDomainPolicy: true,
          allowBinaryDocuments: true,
          customTransport: async () =>
            new Response(ole2, {
              status: 200,
              headers: { 'content-disposition': 'attachment; filename="memo.wps"' }
            })
        })
      ).rejects.toThrow(/\.docx.*PDF/i)
    })

    it('skips Vision OCR in outline_only & look-around modes, avoids false truncated on intentional slices, and rejects out-of-range pages', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'pelago-r1-2-audit-'))
      try {
        writeFileSync(join(dir, 'scan.pdf'), buildMinimalPdf([null, null]))
        let ocrCalls = 0
        const fakeSvc = makeFakeVisionModelFabric(async () => {
          ocrCalls += 1
          return { providerId: 'google', modelId: 'gemini-2.5-flash', text: 'never' }
        })
        const outline = await execDirectReadFile(
          { path: 'scan.pdf', outline_only: true },
          { launchDirectory: dir, sessionId: 's1', modelFabricService: fakeSvc }
        )
        expect(outline.isError).toBe(false)
        expect(ocrCalls).toBe(0)
        expect(outline.text).toContain('2 scanned/image-only page(s) detected')

        const multi = buildMinimalPdf(['Page 1 text body.', 'Page 2 text body.', 'Page 3 text body.'])
        const sliced = await extractPdfGroundingSource(multi, 'm.pdf', 512 * 1024, (d, o) => pdfText(d, o), {
          startPage: 2,
          endPage: 2
        })
        expect(sliced.truncated).toBeUndefined()
        await expect(
          extractPdfGroundingSource(multi, 'm.pdf', 512 * 1024, (d, o) => pdfText(d, o), { startPage: 9 })
        ).rejects.toThrow(/exceeds PDF page count/i)
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('retries missing page individually when 2-page OCR omits markers and rejects non-vision glm-4-preview/qwen-flash', async () => {
      const scannedPdf = buildMinimalPdf([null, null])
      let callNum = 0
      const fakeSvc = makeFakeVisionModelFabric(async (meta) => {
        callNum += 1
        if (callNum === 1) {
          // Model omits delimiters in 2-page batch -> must trigger single-page retries instead of misattributing page 2 to page 1.
          return { providerId: meta.selection.providerId, modelId: meta.selection.modelId, text: 'Unmarked combined blob' }
        }
        return {
          providerId: meta.selection.providerId,
          modelId: meta.selection.modelId,
          text: `Single-page accurate OCR for call ${callNum}`
        }
      })
      const parsed = await extractPdfGroundingSource(scannedPdf, 'retry.pdf', 512 * 1024, (d, o) => pdfText(d, o), {
        visionOcr: {
          modelFabricService: fakeSvc,
          rasterizer: async (req) => ({
            ok: true,
            totalPages: 2,
            pages: req.pageNumbers.map((n) => ({
              pageNumber: n,
              mediaType: 'image/jpeg',
              dataBase64: 'YWJj',
              width: 800,
              height: 1000
            }))
          })
        }
      })
      expect(callNum).toBe(3)
      expect(parsed.text).toContain('Single-page accurate OCR for call 2')
      expect(parsed.text).toContain('Single-page accurate OCR for call 3')

      const nonVisionSvc = {
        ...fakeSvc,
        store: {
          listProviders: async () => ({
            providers: [
              {
                id: 'zhipu',
                enabled: true,
                authHeaderMode: 'bearer',
                keys: [{ id: 'k1', enabled: true }],
                models: [
                  { id: 'glm-4-preview', enabled: true },
                  { id: 'qwen-flash', enabled: true }
                ]
              },
              {
                id: 'anthropic',
                enabled: true,
                authHeaderMode: 'bearer',
                keys: [{ id: 'k2', enabled: true }],
                models: [{ id: 'claude-opus-4-6', enabled: true }]
              }
            ],
            routeGroups: [
              {
                id: 'frontier-grp',
                name: 'Frontier Group',
                enabled: true,
                targets: [{ providerId: 'anthropic', modelId: 'claude-opus-4-6', enabled: true }]
              }
            ]
          })
        } as unknown as ModelFabricRuntimeService['store']
      }
      const allowedEconomy = await resolveVisionOcrCandidates({
        modelFabricService: nonVisionSvc,
        allowedTiers: ['economy', 'balanced']
      })
      expect(allowedEconomy).toEqual([])
    })

    it('reuses session-scoped Vision OCR cache between read_file and extract_grounded without bypassing budget lock or cross-session isolation', async () => {
      const scanPdf = buildMinimalPdf([null])
      let rasterCalls = 0
      let llmCalls = 0
      const fakeSvc = makeFakeVisionModelFabric(async (meta) => {
        llmCalls += 1
        return {
          providerId: meta.selection.providerId,
          modelId: meta.selection.modelId,
          text: '=== OCR_PAGE 1 ===\nTOTAL DUE: USD 13,640.00'
        }
      })
      const fakeRasterizer = async () => {
        rasterCalls += 1
        return {
          ok: true as const,
          totalPages: 1,
          pages: [
            {
              pageNumber: 1,
              mediaType: 'image/jpeg' as const,
              dataBase64: Buffer.from('img').toString('base64'),
              width: 800,
              height: 1000
            }
          ]
        }
      }
      // First call (simulating read_file) populates session cache
      const first = await extractPdfGroundingSource(scanPdf, 'inv.pdf', 128 * 1024, (d, o) => pdfText(d, o), {
        visionOcr: { modelFabricService: fakeSvc, sessionId: 'sess-cache-a', botId: 'bot-a', rasterizer: fakeRasterizer }
      })
      expect(first.text).toContain('USD 13,640.00')
      expect(rasterCalls).toBe(1)
      expect(llmCalls).toBe(1)

      // Second call in same session (simulating extract_grounded) reuses cached OCR with 0 extra raster/LLM calls
      const second = await extractPdfGroundingSource(scanPdf, 'inv.pdf', 128 * 1024, (d, o) => pdfText(d, o), {
        visionOcr: { modelFabricService: fakeSvc, sessionId: 'sess-cache-a', botId: 'bot-a', rasterizer: fakeRasterizer }
      })
      expect(second.text).toBe(first.text)
      expect(rasterCalls).toBe(1)
      expect(llmCalls).toBe(1)

      // Budget lock MUST still block even when cache is warm
      await expect(
        extractPdfGroundingSource(scanPdf, 'inv.pdf', 128 * 1024, (d, o) => pdfText(d, o), {
          visionOcr: {
            modelFabricService: fakeSvc,
            sessionId: 'sess-cache-a',
            botId: 'bot-a',
            checkBudgetHardLocked: () => 'Monthly cap reached',
            rasterizer: fakeRasterizer
          }
        })
      ).rejects.toThrow(/budget is locked/i)

      // Different session MUST NOT share another session's OCR cache
      await extractPdfGroundingSource(scanPdf, 'inv.pdf', 128 * 1024, (d, o) => pdfText(d, o), {
        visionOcr: { modelFabricService: fakeSvc, sessionId: 'sess-cache-b', botId: 'bot-a', rasterizer: fakeRasterizer }
      })
      expect(rasterCalls).toBe(2)
      expect(llmCalls).toBe(2)
    })
  })
})
