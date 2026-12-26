// Unit tests for W2-05 Layers 1-3: Design Contract, 0-Token Preflight & Grounding Linter, and Pure-Node OOXML PPTX Compiler.
import { describe, expect, it } from 'vitest'
import { PelagoPresentationSpecSchema } from '../../shared/pelago-presentations/pelago-presentation-schema'
import type { PelagoPresentationSpec } from '../../shared/pelago-presentations/pelago-presentation-types'
import { verifyClaimsDeterministically } from '../pelago-grounding/pelago-grounded-artifact-builder'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import { extractPptxGroundingSource } from '../pelago-grounding/pelago-pptx-source-parser'
import { computeContrastRatio, lintPresentationSpec } from './pelago-presentation-linter'
import {
  compilePresentationIsolated,
  compilePresentationToPptxBuffer
} from './pelago-pptx-package-builder'

function makeVerifiedFinanceArtifact() {
  const sourceText = [
    'Q3 2026 Executive Financial Report',
    'Total ARR reached $18.4M, up 34% year over year.',
    'Gross margin improved to 78.5% with net dollar retention at 124%.',
    'Enterprise customers grew from 140 in Q1 to 185 in Q2 and 230 in Q3.',
    'Support SLA hit 99.9% uptime across all production regions.',
    'Launch milestones: Jan 2026 Core Engine, Apr 2026 Routing Center, Sep 2026 Grounded Decks.'
  ].join('\n')

  return verifyClaimsDeterministically({
    title: 'Q3 Financial Report',
    producerKind: 'pelago_direct',
    source: {
      kind: 'file',
      label: 'reports/q3-finance.md',
      text: sourceText
    },
    claims: [
      { extractionClass: 'metric', extractionText: 'Total ARR reached $18.4M, up 34% year over year.' },
      { extractionClass: 'metric', extractionText: 'Gross margin improved to 78.5% with net dollar retention at 124%.' },
      { extractionClass: 'metric', extractionText: 'Enterprise customers grew from 140 in Q1 to 185 in Q2 and 230 in Q3.' },
      { extractionClass: 'metric', extractionText: 'Support SLA hit 99.9% uptime across all production regions.' },
      { extractionClass: 'milestone', extractionText: 'Launch milestones: Jan 2026 Core Engine, Apr 2026 Routing Center, Sep 2026 Grounded Decks.' }
    ]
  })
}

function makeExecutiveDeckSpec(artifactId: string): PelagoPresentationSpec {
  return PelagoPresentationSpecSchema.parse({
    title: 'Q3 2026 Executive Business Review',
    subtitle: 'Grounded Operational & Financial Performance',
    author: 'Pelago Finance Analyst',
    company: 'Pelago',
    themeId: 'nebula-aura-light',
    aspectRatio: '16:9',
    slides: [
      {
        id: 'slide-cover',
        layout: 'cover',
        title: 'Q3 2026 Executive Review',
        subtitle: 'Verified financial highlights and strategic roadmap',
        citations: []
      },
      {
        id: 'slide-agenda',
        layout: 'agenda',
        title: 'Board Agenda',
        bullets: ['Executive KPIs', 'Enterprise Growth Chart', 'Regional Table', 'Delivery Timeline'],
        citations: []
      },
      {
        id: 'slide-kpis',
        layout: 'kpi-grid',
        title: 'Headline Financial KPIs',
        kpis: [
          { label: 'Total ARR', value: '$18.4M', delta: '+34% YoY', tone: 'positive' },
          { label: 'Gross Margin', value: '78.5%', detail: 'Expanded efficiency', tone: 'positive' },
          { label: 'Net Retention', value: '124%', detail: 'Enterprise expansion', tone: 'positive' },
          { label: 'SLA Uptime', value: '99.9%', detail: 'All regions', tone: 'neutral' }
        ],
        bullets: ['Every KPI aligns verbatim to Q3 audited financial reporting.'],
        speakerNotes: 'Walk the board through ARR acceleration and margin durability.',
        citations: [
          {
            claimText: 'Total ARR reached $18.4M, up 34% year over year.',
            sourceLabel: 'reports/q3-finance.md',
            artifactId,
            spanId: 'sp_1',
            lineStart: 2,
            lineEnd: 2
          },
          {
            claimText: 'Gross margin improved to 78.5% with net dollar retention at 124%.',
            sourceLabel: 'reports/q3-finance.md',
            artifactId,
            spanId: 'sp_2',
            lineStart: 3,
            lineEnd: 3
          }
        ]
      },
      {
        id: 'slide-chart',
        layout: 'chart',
        title: 'Enterprise Customer Trajectory',
        chart: {
          chartType: 'column',
          title: 'Active Enterprise Accounts',
          categories: ['Q1', 'Q2', 'Q3'],
          series: [{ name: 'Enterprise Accounts', values: [140, 185, 230] }],
          showLegend: false,
          showValues: true,
          valueAxisTitle: 'Customers'
        },
        bullets: ['Enterprise customer base expanded from 140 to 230 accounts.'],
        citations: [
          {
            claimText: 'Enterprise customers grew from 140 in Q1 to 185 in Q2 and 230 in Q3.',
            sourceLabel: 'reports/q3-finance.md',
            artifactId,
            spanId: 'sp_3',
            lineStart: 4,
            lineEnd: 4
          }
        ]
      },
      {
        id: 'slide-table',
        layout: 'table',
        title: 'Verified Performance Summary Table',
        table: {
          headers: ['Metric', 'Current', 'Status'],
          rows: [
            ['Total ARR', '$18.4M', 'On Track'],
            ['Gross Margin', '78.5%', 'Exceeded'],
            ['SLA Uptime', '99.9%', 'Healthy']
          ],
          highlightRows: [0],
          caption: 'Figures audited from reports/q3-finance.md'
        },
        citations: [
          {
            claimText: 'Support SLA hit 99.9% uptime across all production regions.',
            sourceLabel: 'reports/q3-finance.md',
            artifactId,
            spanId: 'sp_4',
            lineStart: 5,
            lineEnd: 5
          }
        ]
      },
      {
        id: 'slide-timeline',
        layout: 'timeline',
        title: 'Product Delivery Milestones',
        timeline: [
          { date: 'Jan 2026', title: 'Core Engine', detail: 'Foundation release' },
          { date: 'Apr 2026', title: 'Routing Center', detail: '3-tier governance' },
          { date: 'Sep 2026', title: 'Grounded Decks', detail: 'Enterprise compiler' }
        ],
        citations: [
          {
            claimText: 'Launch milestones: Jan 2026 Core Engine, Apr 2026 Routing Center, Sep 2026 Grounded Decks.',
            sourceLabel: 'reports/q3-finance.md',
            artifactId,
            spanId: 'sp_5',
            lineStart: 6,
            lineEnd: 6
          }
        ]
      },
      {
        id: 'slide-quote',
        layout: 'quote',
        title: 'Operational Reliability Principle',
        quote: {
          text: 'Support SLA hit 99.9% uptime across all production regions.',
          attribution: 'Q3 Operations Review',
          role: 'Infrastructure Team'
        },
        citations: [
          {
            claimText: 'Support SLA hit 99.9% uptime across all production regions.',
            sourceLabel: 'reports/q3-finance.md',
            artifactId,
            spanId: 'sp_4',
            lineStart: 5,
            lineEnd: 5
          }
        ]
      },
      {
        id: 'slide-summary',
        layout: 'summary',
        title: 'Key Takeaways & Decisions',
        bullets: [
          'Maintain 78.5% gross margin discipline while scaling enterprise adoption.',
          'Continue deterministic grounding across all board deliverables.'
        ],
        media: {
          kind: 'svg',
          svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60"><rect width="100" height="60" fill="#5B4BDB"/></svg>',
          altText: 'Brand accent graphic'
        },
        citations: [
          {
            claimText: 'Gross margin improved to 78.5% with net dollar retention at 124%.',
            sourceLabel: 'reports/q3-finance.md',
            artifactId,
            spanId: 'sp_2',
            lineStart: 3,
            lineEnd: 3
          }
        ]
      }
    ]
  })
}

describe('W2-05 Layers 1-3: Pure-Node OOXML PPTX Compiler & Preflight Grounding Linter', () => {
  it('compiles a valid OOXML .pptx ZIP with Content_Types, rels, slides, notes citations, tables, native charts & SVG media', async () => {
    const artifact = makeVerifiedFinanceArtifact()
    const spec = makeExecutiveDeckSpec(artifact.artifactId)

    const lint = lintPresentationSpec(spec, { artifacts: [artifact], strictGrounding: true })
    expect(lint.valid).toBe(true)
    expect(lint.errors).toEqual([])
    expect(lint.ungroundedNumberCount).toBe(0)
    expect(lint.verifiedCitationCount).toBeGreaterThanOrEqual(7)

    const resolvedMedia = new Map([
      [
        'slide-summary',
        {
          extension: 'svg' as const,
          bytes: Buffer.from(spec.slides[7]!.media!.svg!, 'utf8'),
          altText: 'Brand accent graphic'
        }
      ]
    ])
    const pkg = await compilePresentationIsolated(spec, {
      resolvedMediaBySlideId: resolvedMedia,
      isolateZipInWorker: true
    })
    expect(pkg.slideCount).toBe(8)
    expect(pkg.chartCount).toBe(1)
    expect(pkg.tableCount).toBe(1)
    expect(pkg.byteLength).toBeGreaterThan(2_000)

    // Verify ZIP integrity via Pelago's hardened OOXML reader.
    const zip = openOoxmlZipArchive(pkg.buffer, 'executive-review.pptx')
    expect(zip.validateAllEntriesSafe()).toBe(true)
    expect(zip.hasEntry('[Content_Types].xml')).toBe(true)
    expect(zip.hasEntry('_rels/.rels')).toBe(true)
    expect(zip.hasEntry('ppt/presentation.xml')).toBe(true)
    expect(zip.hasEntry('ppt/_rels/presentation.xml.rels')).toBe(true)
    expect(zip.hasEntry('ppt/theme/theme1.xml')).toBe(true)
    expect(zip.hasEntry('ppt/slides/slide1.xml')).toBe(true)
    expect(zip.hasEntry('ppt/slides/slide8.xml')).toBe(true)
    expect(zip.hasEntry('ppt/notesSlides/notesSlide3.xml')).toBe(true)
    expect(zip.hasEntry('ppt/charts/chart1.xml')).toBe(true)
    expect(zip.hasEntry('ppt/media/media1.svg')).toBe(true)

    const contentTypes = zip.readXmlEntry('[Content_Types].xml')!
    expect(contentTypes).toContain('/ppt/slides/slide1.xml')
    expect(contentTypes).toContain('/ppt/charts/chart1.xml')
    expect(contentTypes).toContain('/ppt/notesSlides/notesSlide3.xml')

    const tableSlideXml = zip.readXmlEntry('ppt/slides/slide5.xml')!
    expect(tableSlideXml).toContain('<a:tbl>')
    expect(tableSlideXml).toContain('$18.4M')

    const chartXml = zip.readXmlEntry('ppt/charts/chart1.xml')!
    expect(chartXml).toContain('<c:barChart>')
    expect(chartXml).toContain('<c:v>230</c:v>')
    expect(chartXml).toContain('Enterprise Accounts')

    const notes3 = zip.readXmlEntry('ppt/notesSlides/notesSlide3.xml')!
    expect(notes3).toContain('Source Grounding Trail:')
    expect(notes3).toContain('reports/q3-finance.md:L2')
    expect(notes3).toContain(artifact.artifactId)

    // Round-trip through Pelago's own PPTX grounding extractor!
    const extracted = extractPptxGroundingSource(pkg.buffer, 'executive-review.pptx')
    expect(extracted.pageCount).toBe(8)
    expect(extracted.text).toContain('--- Slide 1 ---')
    expect(extracted.text).toContain('Headline Financial KPIs')
    expect(extracted.text).toContain('[Speaker Notes]')
    expect(extracted.text).toContain('Source Grounding Trail:')
    expect(extracted.text).toContain('$18.4M')
  })

  it('catches text overflow, font floor violations, low contrast, duplicate titles, and unsafe SVG/path traversal', () => {
    const badSpec = PelagoPresentationSpecSchema.parse({
      title: 'Broken Deck',
      themeId: 'nebula-aura-light',
      customTheme: { background: 'EEEEEE', foreground: 'CCCCCC' },
      design: { requireCitations: false },
      slides: [
        {
          id: 's1',
          layout: 'summary',
          title: 'Duplicate Title',
          bullets: Array.from(
            { length: 14 },
            (_, i) =>
              `Bullet ${i + 1}: This is an intentionally verbose executive bullet point designed to exceed vertical text box capacity cleanly during preflight linting.`
          ),
          overrides: { titleFontPt: 14, bodyFontPt: 9 },
          citations: []
        },
        {
          id: 's2',
          layout: 'summary',
          title: 'Duplicate Title',
          media: {
            kind: 'svg',
            svg: '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg><script>alert(1)</script></svg>',
            altText: 'Bad SVG'
          },
          citations: []
        },
        {
          id: 's3',
          layout: 'summary',
          title: '   ',
          media: {
            kind: 'png',
            path: '../../secrets/token.png',
            altText: 'Traversal'
          },
          citations: []
        }
      ]
    })

    expect(computeContrastRatio('EEEEEE', 'CCCCCC')).toBeLessThan(2)
    const report = lintPresentationSpec(badSpec)
    expect(report.valid).toBe(false)
    const codes = new Set(report.errors.map((e) => e.code))
    expect(codes.has('low_contrast')).toBe(true)
    expect(codes.has('title_font_below_floor')).toBe(true)
    expect(codes.has('body_font_below_floor')).toBe(true)
    expect(codes.has('text_overflow')).toBe(true)
    expect(codes.has('duplicate_slide_title')).toBe(true)
    expect(codes.has('empty_slide_title')).toBe(true)
    expect(codes.has('unsafe_svg')).toBe(true)
    expect(codes.has('unsafe_media_path')).toBe(true)
  })

  it('catches ungrounded numbers, missing citations & unknown artifact citations against PelagoVerifiedArtifact BEFORE compiling', () => {
    const artifact = makeVerifiedFinanceArtifact()
    const hallucinatedDeck = PelagoPresentationSpecSchema.parse({
      title: 'Hallucinated Q3 Deck',
      themeId: 'corporate-clean',
      slides: [
        {
          id: 's-kpi',
          layout: 'kpi-grid',
          title: 'Inflated Metrics',
          kpis: [
            { label: 'Fake ARR', value: '$99.7M', delta: '+412% YoY', tone: 'positive' }
          ],
          citations: []
        },
        {
          id: 's-bad-cite',
          layout: 'summary',
          title: 'Bad Artifact Reference',
          bullets: ['Unverified claim of 67.3% conversion rate.'],
          citations: [
            {
              claimText: 'Conversion rate hit 67.3%',
              sourceLabel: 'reports/q3-finance.md',
              artifactId: artifact.artifactId
            }
          ]
        }
      ]
    })

    const report = lintPresentationSpec(hallucinatedDeck, {
      artifacts: [artifact],
      strictGrounding: true
    })
    expect(report.valid).toBe(false)
    expect(report.ungroundedNumberCount).toBeGreaterThanOrEqual(3)
    const codes = report.errors.map((e) => e.code)
    expect(codes).toContain('missing_citations')
    expect(codes).toContain('ungrounded_number')
    expect(codes).toContain('ungrounded_claim')
  })

  it('compiles line and pie native charts cleanly across dark theme preset', () => {
    const spec = PelagoPresentationSpecSchema.parse({
      title: 'Dark Violet Charts',
      themeId: 'nebula-aura-dark',
      design: { requireCitations: false },
      slides: [
        {
          id: 'line-slide',
          layout: 'chart',
          title: 'Revenue Trend',
          chart: {
            chartType: 'line',
            categories: ['Q1', 'Q2', 'Q3'],
            series: [{ name: 'ARR', values: [12, 15, 18.4] }]
          },
          citations: []
        },
        {
          id: 'pie-slide',
          layout: 'chart',
          title: 'Segment Mix',
          chart: {
            chartType: 'pie',
            categories: ['Enterprise', 'Mid-Market', 'SMB'],
            series: [{ name: 'Share', values: [60, 25, 15] }]
          },
          citations: []
        }
      ]
    })

    const pkg = compilePresentationToPptxBuffer(spec)
    const zip = openOoxmlZipArchive(pkg.buffer, 'dark-charts.pptx')
    expect(zip.readXmlEntry('ppt/charts/chart1.xml')).toContain('<c:lineChart>')
    expect(zip.readXmlEntry('ppt/charts/chart2.xml')).toContain('<c:pieChart>')
    expect(zip.readXmlEntry('ppt/slides/slide1.xml')).toContain('151123')
  })
})
