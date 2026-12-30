// "Business is steady": four weeks between 7,242 and 7,454 looked like ups and downs, because the bars started at 7,050.
import { describe, expect, it } from 'vitest'
import { PelagoPresentationSpecSchema } from '../../shared/pelago-presentations/pelago-presentation-schema'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import { editPptxBytes, parseEditPresentationChanges } from '../pelago-presentations/pelago-pptx-editor'
import { compilePresentationToPptxBuffer } from '../pelago-presentations/pelago-pptx-package-builder'
import { valueAxisScalingXml } from './pelago-chart-scale'
import { buildXlsxFromSheets } from './pelago-xlsx-writer'

const WEEKS = [7242, 7454, 7406, 7327]
const HELD = '<c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling>'

const deck = (chartType: string, values: number[]) =>
  compilePresentationToPptxBuffer(
    PelagoPresentationSpecSchema.parse({
      title: 'D',
      themeId: 'corporate-clean',
      design: { requireCitations: false },
      slides: [{ id: 's1', layout: 'chart', title: 'T', citations: [], chart: { chartType, categories: values.map(String), series: [{ name: 'n', values }] } }]
    })
  ).buffer
const chartOf = (bytes: Uint8Array) => openOoxmlZipArchive(bytes, 'x').readXmlEntry('ppt/charts/chart1.xml')!

describe('where bars start', () => {
  it('is zero when Office would leave it out, and left to Office otherwise', () => {
    expect(valueAxisScalingXml(true, WEEKS)).toBe(HELD)
    for (const [isBars, values] of [[false, WEEKS], [true, [10, 100]], [true, [-5, -5]], [true, [0, 0]], [true, []]] as const) {
      expect(valueAxisScalingXml(isBars, values)).toBe('<c:scaling><c:orientation val="minMax"/></c:scaling>')
    }
  })

  it('holds for slides and workbooks', () => {
    expect(chartOf(deck('column', WEEKS))).toContain(HELD)
    expect(chartOf(deck('bar', WEEKS))).toContain(HELD)
    expect(chartOf(deck('line', WEEKS))).not.toContain('c:min')
    const book = buildXlsxFromSheets([
      {
        name: 'W',
        rows: [['Week', 'Sales'], ...WEEKS.map((value, i) => [`W${i + 1}`, value])],
        charts: [{ type: 'column', title: 'T', categories: 'A2:A5', series: [{ name: 'Sales', values: 'B2:B5' }] }]
      }
    ] as never)
    const bytes = 'bytes' in book ? (book as { bytes: Uint8Array }).bytes : (book as unknown as Uint8Array)
    expect(openOoxmlZipArchive(bytes, 'x').readXmlEntry('xl/charts/chart1.xml')).toContain(HELD)
  })

  it('is given back to Office when a loss comes in, else its bar would not be seen', () => {
    const changed = editPptxBytes(
      deck('column', WEEKS),
      parseEditPresentationChanges([{ slide: 1, chart: 1, set: { n: { 1: -900 } } }])
    ).bytes
    expect(chartOf(changed)).toContain('<c:v>-900</c:v>')
    expect(chartOf(changed)).not.toContain('c:min')
  })
})
