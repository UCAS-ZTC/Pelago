// Native editable OOXML PowerPoint Chart part builder (bar, column, line, pie) + embedded workbook + slide graphicFrame helper.
import type { PelagoPresentationThemePalette } from '../../shared/pelago-presentations/pelago-presentation-themes'
import { valueAxisScalingXml } from '../pelago-office-files/pelago-chart-scale'
import type { PelagoPresentationChartSpec } from '../../shared/pelago-presentations/pelago-presentation-types'
import { columnLetters } from '../pelago-office-files/pelago-xlsx-cells'
import { buildXlsxFromSheets } from '../pelago-office-files/pelago-xlsx-writer'
import { escapeXml, inchesToEmu, type BoxRect } from './pelago-pptx-xml-helpers'

function buildCategoryCacheXml(categories: readonly string[]): string {
  const pts = categories
    .map((cat, idx) => `<c:pt idx="${idx}"><c:v>${escapeXml(cat)}</c:v></c:pt>`)
    .join('')
  return `<c:cat><c:strRef><c:f>Sheet1!$A$2:$A$${categories.length + 1}</c:f><c:strCache><c:ptCount val="${categories.length}"/>${pts}</c:strCache></c:strRef></c:cat>`
}

function buildValueCacheXml(values: readonly number[], colIndex: number): string {
  const colLetter = columnLetters(colIndex + 1)
  const pts = values
    .map((val, idx) => `<c:pt idx="${idx}"><c:v>${Number.isFinite(val) ? val : 0}</c:v></c:pt>`)
    .join('')
  return `<c:val><c:numRef><c:f>Sheet1!$${colLetter}$2:$${colLetter}$${values.length + 1}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${values.length}"/>${pts}</c:numCache></c:numRef></c:val>`
}

function buildSeriesXml(
  chart: PelagoPresentationChartSpec,
  palette: PelagoPresentationThemePalette
): string {
  const catXml = buildCategoryCacheXml(chart.categories)
  return chart.series
    .map((series, idx) => {
      const color = series.color ?? palette.chartPalette[idx % palette.chartPalette.length] ?? palette.accent
      const colLetter = columnLetters(idx + 1)
      const txXml = `<c:tx><c:strRef><c:f>Sheet1!$${colLetter}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${escapeXml(series.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>`
      const spPrXml =
        chart.chartType === 'line'
          ? `<c:spPr><a:ln w="28575"><a:solidFill><a:srgbClr val="${escapeXml(color)}"/></a:solidFill></a:ln></c:spPr>`
          : `<c:spPr><a:solidFill><a:srgbClr val="${escapeXml(color)}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>`
      const pieSlicesXml =
        chart.chartType === 'pie'
          ? chart.categories
              .map((_, pIdx) => {
                const sliceHex =
                  palette.chartPalette[pIdx % palette.chartPalette.length] ?? palette.accent
                return `<c:dPt><c:idx val="${pIdx}"/><c:spPr><a:solidFill><a:srgbClr val="${escapeXml(sliceHex)}"/></a:solidFill></c:spPr></c:dPt>`
              })
              .join('')
          : ''
      const markerXml = chart.chartType === 'line' ? '<c:marker><c:symbol val="circle"/><c:size val="6"/></c:marker>' : ''
      const smoothXml = chart.chartType === 'line' ? '<c:smooth val="0"/>' : ''
      return [
        '<c:ser>',
        `<c:idx val="${idx}"/><c:order val="${idx}"/>`,
        txXml,
        spPrXml,
        pieSlicesXml,
        markerXml,
        catXml,
        buildValueCacheXml(series.values, idx),
        smoothXml,
        '</c:ser>'
      ].join('')
    })
    .join('')
}

function buildDataLabelsXml(showValues: boolean, isPie: boolean): string {
  return [
    '<c:dLbls>',
    `<c:showLegendKey val="0"/>`,
    `<c:showVal val="${showValues ? '1' : '0'}"/>`,
    `<c:showCatName val="${isPie ? '1' : '0'}"/>`,
    '<c:showSerName val="0"/>',
    `<c:showPercent val="${isPie ? '1' : '0'}"/>`,
    '<c:showBubbleSize val="0"/>',
    '</c:dLbls>'
  ].join('')
}

function buildAxisXml(palette: PelagoPresentationThemePalette, chart: PelagoPresentationChartSpec): string {
  const font = escapeXml(palette.bodyFontFace)
  const muted = escapeXml(palette.muted)
  const border = escapeXml(palette.border)
  const scaling = valueAxisScalingXml(
    chart.chartType !== 'line',
    chart.series.flatMap((s) => s.values)
  )
  const valTitleXml = chart.valueAxisTitle
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1000" b="1"><a:solidFill><a:srgbClr val="${muted}"/></a:solidFill><a:latin typeface="${font}"/></a:rPr><a:t>${escapeXml(chart.valueAxisTitle)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
    : ''

  return [
    '<c:catAx>',
    '<c:axId val="1001"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/>',
    '<c:tickLblPos val="nextTo"/>',
    `<c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="${border}"/></a:solidFill></a:ln></c:spPr>`,
    `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1000"><a:solidFill><a:srgbClr val="${muted}"/></a:solidFill><a:latin typeface="${font}"/></a:defRPr></a:pPr></a:p></c:txPr>`,
    '<c:crossAx val="1002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/>',
    '</c:catAx>',
    '<c:valAx>',
    `<c:axId val="1002"/>${scaling}<c:delete val="0"/><c:axPos val="l"/>`,
    `<c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="${border}"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>`,
    valTitleXml,
    '<c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/>',
    '<c:spPr><a:ln><a:noFill/></a:ln></c:spPr>',
    `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1000"><a:solidFill><a:srgbClr val="${muted}"/></a:solidFill><a:latin typeface="${font}"/></a:defRPr></a:pPr></a:p></c:txPr>`,
    '<c:crossAx val="1001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/>',
    '</c:valAx>'
  ].join('')
}

/** Compiles a native editable PowerPoint OOXML chart part (`ppt/charts/chartN.xml`). */
export function buildNativeChartXml(
  chart: PelagoPresentationChartSpec,
  palette: PelagoPresentationThemePalette,
  options: { externalDataRelId?: string } = {}
): string {
  const font = escapeXml(palette.bodyFontFace)
  const fg = escapeXml(palette.foreground)
  const showLegend = chart.showLegend ?? chart.series.length > 1
  const showValues = chart.showValues ?? true
  const seriesXml = buildSeriesXml(chart, palette)

  let plotInner: string
  if (chart.chartType === 'pie') {
    plotInner = `<c:pieChart><c:varyColors val="1"/>${seriesXml}${buildDataLabelsXml(showValues, true)}</c:pieChart>`
  } else if (chart.chartType === 'line') {
    plotInner = [
      '<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>',
      seriesXml,
      buildDataLabelsXml(showValues, false),
      '<c:marker val="1"/><c:axId val="1001"/><c:axId val="1002"/></c:lineChart>',
      buildAxisXml(palette, chart)
    ].join('')
  } else {
    const barDir = chart.chartType === 'bar' ? 'bar' : 'col'
    plotInner = [
      `<c:barChart><c:barDir val="${barDir}"/><c:grouping val="clustered"/><c:varyColors val="0"/>`,
      seriesXml,
      buildDataLabelsXml(showValues, false),
      '<c:gapWidth val="80"/><c:axId val="1001"/><c:axId val="1002"/></c:barChart>',
      buildAxisXml(palette, chart)
    ].join('')
  }

  const titleXml = chart.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1300" b="1"><a:solidFill><a:srgbClr val="${fg}"/></a:solidFill><a:latin typeface="${font}"/></a:rPr><a:t>${escapeXml(chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`
    : '<c:autoTitleDeleted val="1"/>'

  const legendXml = showLegend
    ? `<c:legend><c:legendPos val="b"/><c:overlay val="0"/><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1000"><a:solidFill><a:srgbClr val="${escapeXml(palette.muted)}"/></a:solidFill><a:latin typeface="${font}"/></a:defRPr></a:pPr></a:p></c:txPr></c:legend>`
    : ''

  const externalDataXml = options.externalDataRelId
    ? `<c:externalData r:id="${escapeXml(options.externalDataRelId)}"><c:autoUpdate val="0"/></c:externalData>`
    : ''

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    '<c:date1904 val="0"/><c:lang val="en-US"/><c:roundedCorners val="1"/>',
    `<c:chart>${titleXml}<c:plotArea><c:layout/>${plotInner}</c:plotArea>${legendXml}<c:plotVisOnly val="1"/></c:chart>`,
    `<c:spPr><a:solidFill><a:srgbClr val="${escapeXml(palette.surface)}"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="${escapeXml(palette.border)}"/></a:solidFill></a:ln></c:spPr>`,
    externalDataXml,
    '</c:chartSpace>'
  ].join('')
}

/** Builds the embedded Excel `.xlsx` workbook matching `Sheet1` references in `buildNativeChartXml`. */
export function buildChartEmbeddedWorkbook(chart: PelagoPresentationChartSpec): Buffer {
  const headerRow: (string | number)[] = ['', ...chart.series.map((s) => s.name)]
  const dataRows = chart.categories.map((cat, rIdx) => [
    cat,
    ...chart.series.map((s) => {
      const v = s.values[rIdx]
      return typeof v === 'number' && Number.isFinite(v) ? v : 0
    })
  ])
  return buildXlsxFromSheets([{ name: 'Sheet1', rows: [headerRow, ...dataRows], header: true }]).bytes
}

/** Builds `ppt/charts/_rels/chartN.xml.rels` linking a chart to its own embedded Excel workbook. */
export function buildChartWorkbookRelsXml(chartIndex: number): string {
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/package" Target="../embeddings/Microsoft_Excel_Worksheet${chartIndex}.xlsx"/>` +
    '</Relationships>'
  )
}

/** Builds all ZIP entries and Content_Types Override lines for one compiled chart (+ optional embedded workbook). */
export function buildCompiledChartPackageParts(chartEntry: {
  index: number
  xml: string
  workbookBytes?: Buffer
}): {
  override: string
  entries: { path: string; data: string | Uint8Array; compress?: boolean }[]
  hasWorkbook: boolean
} {
  const cIdx = chartEntry.index
  const entries: { path: string; data: string | Uint8Array; compress?: boolean }[] = [
    { path: `ppt/charts/chart${cIdx}.xml`, data: chartEntry.xml }
  ]
  if (chartEntry.workbookBytes) {
    entries.push(
      { path: `ppt/charts/_rels/chart${cIdx}.xml.rels`, data: buildChartWorkbookRelsXml(cIdx) },
      { path: `ppt/embeddings/Microsoft_Excel_Worksheet${cIdx}.xlsx`, data: chartEntry.workbookBytes, compress: false }
    )
  }
  return {
    override: `<Override PartName="/ppt/charts/chart${cIdx}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`,
    entries,
    hasWorkbook: Boolean(chartEntry.workbookBytes)
  }
}

/** Builds the `<p:graphicFrame>` referencing an embedded native OOXML chart relationship ID. */
export function buildChartGraphicFrameXml(args: {
  shapeId: number
  name: string
  relId: string
  rect: BoxRect
}): string {
  return [
    '<p:graphicFrame>',
    `<p:nvGraphicFramePr><p:cNvPr id="${args.shapeId}" name="${escapeXml(args.name)}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>`,
    `<p:xfrm><a:off x="${inchesToEmu(args.rect.x)}" y="${inchesToEmu(args.rect.y)}"/><a:ext cx="${inchesToEmu(args.rect.w)}" cy="${inchesToEmu(args.rect.h)}"/></p:xfrm>`,
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart">',
    `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="${escapeXml(args.relId)}"/>`,
    '</a:graphicData></a:graphic>',
    '</p:graphicFrame>'
  ].join('')
}
