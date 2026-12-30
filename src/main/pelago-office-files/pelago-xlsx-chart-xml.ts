// DrawingML XML emitters for Excel column, bar, line, and pie charts with cached labels and values.
import { valueAxisScalingXml } from './pelago-chart-scale'
import { escapeOfficeXml, OFFICE_REL_NS, OFFICE_XML_HEADER } from './pelago-office-xml'
import type { ChartType } from './pelago-xlsx-options'

export const CHART_NS = 'http://schemas.openxmlformats.org/drawingml/2006/chart'
export const DRAWING_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main'
export const XDR_NS = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'

/** Restrained boardroom palette (sRGB hex without #) for bars, lines, and pie slices. */
const CHART_PALETTE = [
  '2B5B84',
  'C87D32',
  '2F855A',
  '6B5B95',
  'B85450',
  '4A8B9C',
  '7C8594',
  '8C6D46'
] as const

export type ChartCellPoint = {
  kind: 'number' | 'text' | 'blank' | 'uncalculated' | 'error'
  num?: number
  text?: string
  format?: string
}

export type ChartSeriesXmlInput = {
  name: string
  formula: string
  points: readonly ChartCellPoint[]
}

function buildCategoryXml(formula: string, points: readonly ChartCellPoint[]): string {
  const nonBlank = points.filter((p) => p.kind !== 'blank')
  const allNumeric = nonBlank.length > 0 && nonBlank.every((p) => p.kind === 'number')
  if (allNumeric) {
    const fmt = nonBlank[0]?.format ?? 'General'
    const pts = points
      .map((p, idx) => (p.kind === 'number' ? `<c:pt idx="${idx}"><c:v>${p.num}</c:v></c:pt>` : ''))
      .join('')
    return `<c:cat><c:numRef><c:f>${escapeOfficeXml(formula)}</c:f><c:numCache><c:formatCode>${escapeOfficeXml(fmt)}</c:formatCode><c:ptCount val="${points.length}"/>${pts}</c:numCache></c:numRef></c:cat>`
  }
  const pts = points
    .map((p, idx) => {
      const val = p.kind === 'number' ? String(p.num) : p.text ?? ''
      return val ? `<c:pt idx="${idx}"><c:v>${escapeOfficeXml(val)}</c:v></c:pt>` : ''
    })
    .join('')
  return `<c:cat><c:strRef><c:f>${escapeOfficeXml(formula)}</c:f><c:strCache><c:ptCount val="${points.length}"/>${pts}</c:strCache></c:strRef></c:cat>`
}

function buildValuesXml(formula: string, points: readonly ChartCellPoint[]): string {
  const fmt = points.find((p) => p.format)?.format ?? 'General'
  const pts = points
    .map((p, idx) =>
      p.kind === 'number' && Number.isFinite(p.num)
        ? `<c:pt idx="${idx}"><c:v>${p.num}</c:v></c:pt>`
        : ''
    )
    .join('')
  return `<c:val><c:numRef><c:f>${escapeOfficeXml(formula)}</c:f><c:numCache><c:formatCode>${escapeOfficeXml(fmt)}</c:formatCode><c:ptCount val="${points.length}"/>${pts}</c:numCache></c:numRef></c:val>`
}

function fontDef(sizeHundredths: number, color: string, bold = false): string {
  const b = bold ? ' b="1"' : ''
  return `<a:defRPr sz="${sizeHundredths}"${b}><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/></a:defRPr>`
}

function buildAxesXml(type: 'column' | 'bar' | 'line', series: readonly ChartSeriesXmlInput[]): string {
  const scaling = valueAxisScalingXml(
    type !== 'line',
    series.flatMap((s) => s.points.flatMap((p) => (p.kind === 'number' && p.num !== undefined ? [p.num] : [])))
  )
  const isBar = type === 'bar'
  const catPos = isBar ? 'l' : 'b'
  const valPos = isBar ? 'b' : 'l'
  const txPr = `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${fontDef(900, '4B5563')}</a:pPr></a:p></c:txPr>`
  const catAxis = [
    '<c:catAx><c:axId val="1001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/>',
    `<c:axPos val="${catPos}"/><c:numFmt formatCode="General" sourceLinked="1"/>`,
    '<c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>',
    '<c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="D1D5DB"/></a:solidFill></a:ln></c:spPr>',
    txPr,
    '<c:crossAx val="1002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/></c:catAx>'
  ].join('')
  const valAxis = [
    `<c:valAx><c:axId val="1002"/>${scaling}<c:delete val="0"/>`,
    `<c:axPos val="${valPos}"/>`,
    '<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="E5E7EB"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>',
    '<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>',
    '<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>',
    txPr,
    '<c:crossAx val="1001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>'
  ].join('')
  return `${catAxis}${valAxis}`
}

/** Emits a complete OOXML `xl/charts/chartN.xml` part. */
export function buildExcelChartXml(args: {
  type: ChartType
  title: string
  catFormula: string
  catPoints: readonly ChartCellPoint[]
  series: readonly ChartSeriesXmlInput[]
}): string {
  const { type, title, catFormula, catPoints, series } = args
  const catXml = buildCategoryXml(catFormula, catPoints)
  const serXml = series
    .map((s, idx) => {
      const color = CHART_PALETTE[idx % CHART_PALETTE.length]!
      const tx = `<c:tx><c:v>${escapeOfficeXml(s.name)}</c:v></c:tx>`
      const valXml = buildValuesXml(s.formula, s.points)
      if (type === 'line') {
        const marker =
          catPoints.length > 60
            ? '<c:marker><c:symbol val="none"/></c:marker>'
            : `<c:marker><c:symbol val="circle"/><c:size val="${catPoints.length > 20 ? 4 : 5}"/><c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr></c:marker>`
        return `<c:ser><c:idx val="${idx}"/><c:order val="${idx}"/>${tx}<c:spPr><a:ln w="25400"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:ln></c:spPr>${marker}${catXml}${valXml}<c:smooth val="0"/></c:ser>`
      }
      if (type === 'pie') {
        const slices = catPoints
          .map(
            (_, pIdx) =>
              `<c:dPt><c:idx val="${pIdx}"/><c:spPr><a:solidFill><a:srgbClr val="${CHART_PALETTE[pIdx % CHART_PALETTE.length]!}"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>`
          )
          .join('')
        return `<c:ser><c:idx val="${idx}"/><c:order val="${idx}"/>${tx}${slices}${catXml}${valXml}</c:ser>`
      }
      return `<c:ser><c:idx val="${idx}"/><c:order val="${idx}"/>${tx}<c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr><c:invertIfNegative val="0"/>${catXml}${valXml}</c:ser>`
    })
    .join('')

  let plotAreaInner: string
  if (type === 'pie') {
    const dLbls =
      '<c:dLbls><c:showLegendKey val="0"/><c:showVal val="0"/><c:showCatName val="1"/><c:showSerName val="0"/><c:showPercent val="1"/><c:showBubbleSize val="0"/><c:showLeaderLines val="1"/></c:dLbls>'
    plotAreaInner = `<c:pieChart><c:varyColors val="1"/>${serXml}${dLbls}</c:pieChart>`
  } else if (type === 'line') {
    plotAreaInner = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${serXml}<c:marker val="1"/><c:axId val="1001"/><c:axId val="1002"/></c:lineChart>${buildAxesXml('line', series)}`
  } else {
    const barDir = type === 'bar' ? 'bar' : 'col'
    plotAreaInner = `<c:barChart><c:barDir val="${barDir}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${serXml}<c:gapWidth val="100"/><c:axId val="1001"/><c:axId val="1002"/></c:barChart>${buildAxesXml(type, series)}`
  }

  const titleXml = title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${fontDef(1200, '1F2937', true)}</a:pPr><a:r><a:rPr sz="1200" b="1"><a:solidFill><a:srgbClr val="1F2937"/></a:solidFill><a:latin typeface="Microsoft YaHei"/><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>${escapeOfficeXml(title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>`
    : '<c:autoTitleDeleted val="1"/>'
  const showLegend = type === 'pie' || series.length > 1
  const legendXml = showLegend
    ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr>${fontDef(900, '4B5563')}</a:pPr></a:p></c:txPr></c:legend>`
    : ''

  return (
    `${OFFICE_XML_HEADER}<c:chartSpace xmlns:c="${CHART_NS}" xmlns:a="${DRAWING_NS}" xmlns:r="${OFFICE_REL_NS}">` +
    '<c:date1904 val="0"/><c:lang val="zh-CN"/><c:roundedCorners val="0"/>' +
    `<c:chart>${titleXml}<c:plotArea><c:layout/>${plotAreaInner}</c:plotArea>${legendXml}<c:plotVisOnly val="1"/></c:chart>` +
    '<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="E5E7EB"/></a:solidFill></a:ln></c:spPr></c:chartSpace>'
  )
}
