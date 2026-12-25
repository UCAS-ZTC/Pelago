// Regression tests for Pelago v0.1.20 Grounding & Office/ZIP Parsing fixes: P0-9 & P1-33.
import { crc32, deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  extractDocxGroundingSource,
  extractPptxGroundingSource,
  extractXlsxGroundingSource
} from './pelago-ooxml-source-parser'
import { openOoxmlZipArchive } from './pelago-ooxml-zip'
import { alignExtractionToSource, buildSourceAlignmentIndex } from './pelago-word-aligner'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import type { PelagoModelClassificationOverride } from '../../shared/ztc-bots/pelago-model-registry-schema'
import { vi } from 'vitest'

const registryMocks = vi.hoisted(() => ({
  overrides: [] as PelagoModelClassificationOverride[]
}))

vi.mock('../bots/pelago-model-routing/pelago-model-registry-store', () => ({
  readModelCatalogOverrides: async () => registryMocks.overrides,
  readCompanyModelPolicy: async () => null
}))

import { resolveExtractionModelSelection } from './pelago-grounded-model-selection'
import { resolveVisionOcrCandidates } from './pelago-vision-model-selection'

function alignClaimToSource(source: string, claim: string) {
  return alignExtractionToSource(buildSourceAlignmentIndex(source), claim)
}

function makeZip(entries: Record<string, string | Buffer>, compress = true): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const dataBuf = compress ? deflateRawSync(rawBuf) : rawBuf
    const method = compress ? 8 : 0
    const checksum = crc32(rawBuf) >>> 0

    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(method, 8)
    lh.writeUInt32LE(checksum, 14)
    lh.writeUInt32LE(dataBuf.byteLength, 18)
    lh.writeUInt32LE(rawBuf.byteLength, 22)
    lh.writeUInt16LE(nameBuf.byteLength, 26)
    localParts.push(lh, nameBuf, dataBuf)

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(method, 10)
    cd.writeUInt32LE(checksum, 16)
    cd.writeUInt32LE(dataBuf.byteLength, 20)
    cd.writeUInt32LE(rawBuf.byteLength, 24)
    cd.writeUInt16LE(nameBuf.byteLength, 28)
    cd.writeUInt32LE(offset, 42)
    centralParts.push(cd, nameBuf)
    offset += lh.byteLength + nameBuf.byteLength + dataBuf.byteLength
  }
  const cdBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(Object.keys(entries).length, 8)
  eocd.writeUInt16LE(Object.keys(entries).length, 10)
  eocd.writeUInt32LE(cdBuf.byteLength, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, cdBuf, eocd])
}

describe('Pelago v0.1.20 Source Grounding & OOXML Stress Fixes', () => {
  it('[P0-9] enforces bidirectional numeric unit integrity (blocks dropping 亿/万/million/billion/%/$)', () => {
    expect(alignClaimToSource('2026年营收达到 5 亿元，同比增长明显。', '营收 5 元').alignmentStatus).toBe(
      'ungrounded'
    )
    expect(alignClaimToSource('2026年营收达到 5 亿元', '5').alignmentStatus).toBe('ungrounded')
    expect(alignClaimToSource('Contract value is 12 million USD.', 'Contract value is 12').alignmentStatus).toBe(
      'ungrounded'
    )
    expect(alignClaimToSource('Total valuation reached 3 billion EUR.', 'valuation 3').alignmentStatus).toBe(
      'ungrounded'
    )
    expect(alignClaimToSource('毛利率达到 18.5% 创历史新高', '毛利率达到 18.5').alignmentStatus).toBe(
      'ungrounded'
    )
    expect(alignClaimToSource('Operating cost was $420 this month.', 'Operating cost was 420').alignmentStatus).toBe(
      'ungrounded'
    )
    // Exact unit preservation passes cleanly.
    expect(alignClaimToSource('2026年营收达到 5 亿元，同比增长明显。', '营收达到 5 亿').alignmentStatus).not.toBe(
      'ungrounded'
    )
    expect(alignClaimToSource('毛利率达到 18.5% 创历史新高', '18.5%').alignmentStatus).toBe('exact')
  })

  it('[P0-9] treats accounting negative parens (500)/($1,200) as negative while keeping positive (12.5%) intact', () => {
    expect(alignClaimToSource('Net income (500) USD', 'Net income 500 USD').alignmentStatus).toBe('ungrounded')
    expect(alignClaimToSource('Net loss ($1,200) in Q1', '$1,200').alignmentStatus).toBe('ungrounded')
    expect(alignClaimToSource('同比增长 (12.5%) 表现稳健', '12.5%').alignmentStatus).toBe('exact')
    expect(alignClaimToSource('Revenue rose (100%) year over year', '100%').alignmentStatus).toBe('exact')
    expect(alignClaimToSource('Published in (2025) report', '2025').alignmentStatus).toBe('exact')
  })

  it('[P0-9] blocks expanded negation flips without false-positiving expanded ZH non-negating compounds', () => {
    expect(
      alignClaimToSource('公司否认存在重大财务违规行为。', '公司存在重大财务违规行为').alignmentStatus
    ).toBe('ungrounded')
    expect(
      alignClaimToSource('系统严禁向外部导出敏感客户数据。', '向外部导出敏感客户数据').alignmentStatus
    ).toBe('ungrounded')
    expect(
      alignClaimToSource('The board denied the acquisition proposal.', 'board acquisition proposal')
        .alignmentStatus
    ).toBe('ungrounded')
    expect(
      alignClaimToSource('Service failed to meet SLA target.', 'Service meet SLA target').alignmentStatus
    ).toBe('ungrounded')

    // Non-negating ZH compounds must NOT trigger negation false positives.
    expect(
      alignClaimToSource('不动产估值较上年表现不错，实现无缝衔接。', '不动产估值较上年表现不错')
        .alignmentStatus
    ).toBe('exact')
    expect(
      alignClaimToSource('不锈钢产能带来不少增量，走势不可逆。', '不锈钢产能带来不少增量').alignmentStatus
    ).toBe('exact')
  })

  it('[P0-9] formats XLSX styles.xml percentages & currencies, propagates mergeCells, and annotates uncached formulas', () => {
    const xlsx = makeZip({
      'xl/workbook.xml': `<?xml version="1.0"?><workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Summary" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': `<?xml version="1.0"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      'xl/sharedStrings.xml': `<?xml version="1.0"?><sst><si><t>Metric</t></si><si><t>Value</t></si><si><t>Q1 Margin</t></si><si><t>Revenue</t></si><si><t>Group Header</t></si><si><t>Uncached</t></si></sst>`,
      'xl/styles.xml': `<?xml version="1.0"?>
        <styleSheet>
          <numFmts count="2">
            <numFmt numFmtId="164" formatCode="0.0%"/>
            <numFmt numFmtId="165" formatCode="&quot;¥&quot;#,##0.00"/>
          </numFmts>
          <cellXfs count="3">
            <xf numFmtId="0"/>
            <xf numFmtId="164"/>
            <xf numFmtId="165"/>
          </cellXfs>
        </styleSheet>`,
      'xl/worksheets/sheet1.xml': `<?xml version="1.0"?>
        <worksheet>
          <sheetData>
            <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
            <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" s="1"><v>0.185</v></c></row>
            <row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3" s="2"><v>1250.5</v></c></row>
            <row r="4"><c r="A4" t="s"><v>4</v></c></row>
            <row r="5"><c r="A5" t="s"><v>5</v></c><c r="B5"><f>SUM(B2:B3)</f></c></row>
          </sheetData>
          <mergeCells count="1"><mergeCell ref="A4:B4"/></mergeCells>
        </worksheet>`
    })

    const extracted = extractXlsxGroundingSource(xlsx, 'finance.xlsx')
    expect(extracted.text).toContain('18.5%')
    expect(extracted.text).toContain('¥1,250.50')
    expect(extracted.text).toContain('Group Header\tGroup Header')
    expect(extracted.text).toContain('[formula: =SUM(B2:B3)]')
    expect(alignClaimToSource(extracted.text, '18.5%').alignmentStatus).toBe('exact')
  })

  it('[P1-33] extracts DOCX headers/footers, PPTX speaker notes, and still rejects real Zip Bombs', () => {
    const docx = makeZip({
      'word/header1.xml':
        '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>CONFIDENTIAL BOARD MEMO</w:t></w:r></w:p></w:hdr>',
      'word/document.xml':
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Main body clause 99.</w:t></w:r></w:p></w:body></w:document>',
      'word/footer1.xml':
        '<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>Footer Legal Notice 2026</w:t></w:r></w:p></w:ftr>'
    })
    const docxParsed = extractDocxGroundingSource(docx, 'memo.docx')
    expect(docxParsed.text).toContain('CONFIDENTIAL BOARD MEMO')
    expect(docxParsed.text).toContain('Main body clause 99.')
    expect(docxParsed.text).toContain('Footer Legal Notice 2026')

    const pptx = makeZip({
      'ppt/slides/slide1.xml':
        '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Q4 Revenue Deck</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
      'ppt/slides/_rels/slide1.xml.rels':
        '<Relationships><Relationship Id="rId2" Target="../notesSlides/notesSlide1.xml"/></Relationships>',
      'ppt/notesSlides/notesSlide1.xml':
        '<p:notes xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Speaker note: emphasize 42% margin expansion.</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:notes>'
    })
    const pptxParsed = extractPptxGroundingSource(pptx, 'deck.pptx')
    expect(pptxParsed.text).toContain('Q4 Revenue Deck')
    expect(pptxParsed.text).toContain('[Speaker Notes]')
    expect(pptxParsed.text).toContain('emphasize 42% margin expansion.')
    expect(pptxParsed.pageLineRanges?.[0]?.page).toBe(1)

    // Real Zip Bomb (> 500x inflation ratio) must still be rejected.
    const hugeZeros = Buffer.alloc(6 * 1024 * 1024, 0x41)
    const bombZip = makeZip({ 'word/document.xml': hugeZeros }, true)
    const reader = openOoxmlZipArchive(bombZip)
    expect(() => reader.readXmlEntry('word/document.xml')).toThrow(/compression ratio|uncompressed/i)
  })

  it('[R1-23] attributes grounding & vision Model Fabric selections to pelago-direct (never claude/codex) and honors pelago-direct overrides', async () => {
    const providers: ModelFabricProvider[] = [
      {
        id: 'my-gateway',
        label: 'Custom Gateway',
        presetId: 'custom',
        protocol: 'anthropic-messages',
        baseUrl: 'https://api.example.com',
        authHeaderMode: 'x-api-key',
        enabled: true,
        keys: [
          {
            keyId: 'k1',
            label: 'Key 1',
            maskedTail: '...1234',
            enabled: true,
            order: 0,
            addedAt: 1
          }
        ],
        models: [
          { id: 'custom-extractor', enabled: true, tier: 'frontier' },
          { id: 'custom-vl', enabled: true, tier: 'economy', specialties: ['vision'] }
        ],
        failover: { cooldownMs: 60_000, maxAttempts: 2 },
        createdAt: 1,
        updatedAt: 1
      }
    ]
    const fakeSvc = {
      store: {
        listProviders: async () => ({ providers, routeGroups: [] })
      },
      completeIrText: vi.fn()
    } as unknown as ModelFabricRuntimeService

    // Override `my-gateway/custom-extractor` under `pelago-direct` scope from frontier -> economy.
    registryMocks.overrides = [
      {
        pattern: 'pelago-direct@my-gateway::custom-extractor',
        matchKind: 'exact',
        tier: 'economy',
        updatedAt: 1
      }
    ]
    try {
      const extraction = await resolveExtractionModelSelection(
        fakeSvc,
        'my-gateway/custom-extractor',
        ['economy']
      )
      expect(extraction.agent).toBe('pelago-direct')
      expect(extraction.tier).toBe('economy')
      expect(extraction.selection).toEqual({
        providerId: 'my-gateway',
        modelId: 'custom-extractor'
      })

      const visionCandidates = await resolveVisionOcrCandidates({
        modelFabricService: fakeSvc,
        allowedTiers: ['economy', 'balanced']
      })
      expect(visionCandidates.length).toBeGreaterThan(0)
      for (const candidate of visionCandidates) {
        expect(candidate.agent).toBe('pelago-direct')
        expect(candidate.agent).not.toBe('claude')
        expect(candidate.agent).not.toBe('codex')
      }
    } finally {
      registryMocks.overrides = []
    }
  })
})
