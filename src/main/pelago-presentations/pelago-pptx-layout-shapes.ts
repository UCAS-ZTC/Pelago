// Executive slide body DrawingML shape builders for KPI, two-column, chart, table, timeline & quote layouts.
import type { PelagoPresentationThemePalette } from '../../shared/pelago-presentations/pelago-presentation-themes'
import type { PelagoPresentationSlideSpec } from '../../shared/pelago-presentations/pelago-presentation-types'
import {
  buildChartEmbeddedWorkbook,
  buildChartGraphicFrameXml,
  buildNativeChartXml
} from './pelago-pptx-chart-xml'
import {
  buildAccentShapeXml,
  buildTableXml,
  buildTextBoxXml,
  type BoxRect,
  type TextParagraphInput
} from './pelago-pptx-xml-helpers'

export type SlideLayoutEmitContext = {
  slide: PelagoPresentationSlideSpec
  palette: PelagoPresentationThemePalette
  fg: string
  accent: string
  bodyPt: number
  compact: boolean
  contentY: number
  sx: (v: number) => number
  nextId: () => number
  shapes: string[]
  attachMediaInRect: (rect: BoxRect) => void
  hasMedia: boolean
  registerChart: (xml: string, workbookBytes?: Buffer) => string
}

export function makeBulletParagraphs(
  bullets: readonly string[],
  fontFace: string,
  fontSizePt: number,
  color: string,
  compact: boolean,
  numbered = false
): TextParagraphInput[] {
  return bullets.map((text, idx) => ({
    text: numbered ? `${idx + 1}. ${text}` : text,
    fontFace,
    fontSizePt,
    color,
    bulletChar: numbered ? undefined : '\u2022',
    spaceAfterPt: compact ? 6 : 10,
    lineSpacingPct: compact ? 112 : 122
  }))
}

export function emitSlideBodyShapes(ctx: SlideLayoutEmitContext): void {
  const { slide, palette, fg, accent, bodyPt, compact, contentY, sx, nextId, shapes } = ctx
  if (slide.layout === 'kpi-grid' && slide.kpis?.length) {
    const kpis = slide.kpis.slice(0, 4)
    const gap = sx(0.28)
    const cardW = (sx(11.8) - gap * (kpis.length - 1)) / kpis.length
    kpis.forEach((kpi, idx) => {
      const toneColor =
        kpi.tone === 'positive'
          ? palette.success
          : kpi.tone === 'warning'
            ? palette.warning
            : kpi.tone === 'negative'
              ? palette.danger
              : accent
      const cardParas: TextParagraphInput[] = [
        { text: kpi.label, fontFace: palette.bodyFontFace, fontSizePt: 12, color: palette.muted, bold: true, spaceAfterPt: 6 },
        { text: kpi.value, fontFace: palette.headFontFace, fontSizePt: 30, color: fg, bold: true, spaceAfterPt: 4 }
      ]
      if (kpi.delta) {
        cardParas.push({ text: kpi.delta, fontFace: palette.bodyFontFace, fontSizePt: 13, color: toneColor, bold: true, spaceAfterPt: 4 })
      }
      if (kpi.detail) {
        cardParas.push({ text: kpi.detail, fontFace: palette.bodyFontFace, fontSizePt: 11, color: palette.muted })
      }
      shapes.push(
        buildTextBoxXml({
          shapeId: nextId(),
          name: `kpi-card-${idx + 1}`,
          rect: { x: sx(0.72) + idx * (cardW + gap), y: contentY, w: cardW, h: 2.55 },
          paragraphs: cardParas,
          fillHex: palette.surface,
          borderHex: palette.border,
          borderWidthPt: 1,
          rounded: true,
          padIn: 0.16
        })
      )
    })
    if (slide.bullets?.length) {
      shapes.push(
        buildTextBoxXml({
          shapeId: nextId(),
          name: 'kpi-takeaways',
          rect: { x: sx(0.72), y: contentY + 2.8, w: sx(11.8), h: 2.2 },
          paragraphs: makeBulletParagraphs(slide.bullets, palette.bodyFontFace, bodyPt, fg, compact)
        })
      )
    }
    return
  }

  if (slide.layout === 'two-column') {
    const leftParas: TextParagraphInput[] = []
    if (slide.leftColumn?.heading) {
      leftParas.push({ text: slide.leftColumn.heading, fontFace: palette.headFontFace, fontSizePt: bodyPt + 3, color: accent, bold: true, spaceAfterPt: 10 })
    }
    leftParas.push(...makeBulletParagraphs(slide.leftColumn?.bullets ?? slide.bullets ?? [], palette.bodyFontFace, bodyPt, fg, compact))
    shapes.push(
      buildTextBoxXml({
        shapeId: nextId(),
        name: 'col-left',
        rect: { x: sx(0.72), y: contentY, w: sx(5.65), h: 4.9 },
        paragraphs: leftParas,
        fillHex: palette.surface,
        borderHex: palette.border,
        rounded: true,
        padIn: 0.18
      })
    )
    if (ctx.hasMedia && !slide.rightColumn) {
      ctx.attachMediaInRect({ x: sx(6.75), y: contentY, w: sx(5.75), h: 4.9 })
      return
    }
    const rightParas: TextParagraphInput[] = []
    if (slide.rightColumn?.heading) {
      rightParas.push({ text: slide.rightColumn.heading, fontFace: palette.headFontFace, fontSizePt: bodyPt + 3, color: accent, bold: true, spaceAfterPt: 10 })
    }
    rightParas.push(...makeBulletParagraphs(slide.rightColumn?.bullets ?? [], palette.bodyFontFace, bodyPt, fg, compact))
    shapes.push(
      buildTextBoxXml({
        shapeId: nextId(),
        name: 'col-right',
        rect: { x: sx(6.75), y: contentY, w: sx(5.75), h: 4.9 },
        paragraphs: rightParas,
        fillHex: palette.surface,
        borderHex: palette.border,
        rounded: true,
        padIn: 0.18
      })
    )
    return
  }

  if (slide.layout === 'chart' && slide.chart) {
    const chartRelId = ctx.registerChart(
      buildNativeChartXml(slide.chart, palette, { externalDataRelId: 'rId1' }),
      buildChartEmbeddedWorkbook(slide.chart)
    )
    const hasBullets = Boolean(slide.bullets?.length)
    shapes.push(
      buildChartGraphicFrameXml({
        shapeId: nextId(),
        name: `chart-${slide.id}`,
        relId: chartRelId,
        rect: { x: sx(0.72), y: contentY, w: sx(hasBullets ? 7.65 : 11.8), h: 4.9 }
      })
    )
    if (hasBullets) {
      shapes.push(
        buildTextBoxXml({
          shapeId: nextId(),
          name: 'chart-insights',
          rect: { x: sx(8.62), y: contentY, w: sx(3.9), h: 4.9 },
          paragraphs: makeBulletParagraphs(slide.bullets!, palette.bodyFontFace, bodyPt, fg, compact),
          fillHex: palette.surface,
          borderHex: palette.border,
          rounded: true,
          padIn: 0.16
        })
      )
    }
    return
  }

  if (slide.layout === 'table' && slide.table) {
    shapes.push(
      buildTableXml({
        shapeId: nextId(),
        name: `table-${slide.id}`,
        rect: { x: sx(0.72), y: contentY, w: sx(11.8), h: 4.35 },
        table: slide.table,
        palette,
        fontSizePt: Math.min(bodyPt, 14)
      })
    )
    if (slide.table.caption || slide.bullets?.length) {
      shapes.push(
        buildTextBoxXml({
          shapeId: nextId(),
          name: 'table-caption',
          rect: { x: sx(0.72), y: contentY + 4.48, w: sx(11.8), h: 0.65 },
          paragraphs: [
            { text: slide.table.caption ?? slide.bullets?.[0] ?? '', fontFace: palette.bodyFontFace, fontSizePt: 12, color: palette.muted }
          ]
        })
      )
    }
    return
  }

  if (slide.layout === 'timeline' && slide.timeline?.length) {
    const steps = slide.timeline.slice(0, 6)
    const gap = sx(0.22)
    const stepW = (sx(11.8) - gap * (steps.length - 1)) / steps.length
    shapes.push(
      buildAccentShapeXml({
        shapeId: nextId(),
        name: 'timeline-axis',
        rect: { x: sx(0.72), y: contentY + 0.52, w: sx(11.8), h: 0.05 },
        fillHex: accent
      })
    )
    steps.forEach((item, idx) => {
      const paras: TextParagraphInput[] = [
        { text: item.date, fontFace: palette.headFontFace, fontSizePt: 13, color: accent, bold: true, spaceAfterPt: 6 },
        { text: item.title, fontFace: palette.headFontFace, fontSizePt: bodyPt + 1, color: fg, bold: true, spaceAfterPt: 6 }
      ]
      if (item.detail) {
        paras.push({ text: item.detail, fontFace: palette.bodyFontFace, fontSizePt: bodyPt - 1, color: palette.muted })
      }
      shapes.push(
        buildTextBoxXml({
          shapeId: nextId(),
          name: `timeline-step-${idx + 1}`,
          rect: { x: sx(0.72) + idx * (stepW + gap), y: contentY + 0.85, w: stepW, h: 3.85 },
          paragraphs: paras,
          fillHex: palette.surface,
          borderHex: palette.border,
          rounded: true,
          padIn: 0.14
        })
      )
    })
    return
  }

  if (slide.layout === 'quote' && slide.quote) {
    shapes.push(
      buildAccentShapeXml({
        shapeId: nextId(),
        name: 'quote-bar',
        rect: { x: sx(0.95), y: 2, w: sx(0.12), h: 3.1 },
        fillHex: accent
      }),
      buildTextBoxXml({
        shapeId: nextId(),
        name: 'quote-body',
        rect: { x: sx(1.3), y: 1.95, w: sx(10.8), h: 3.2 },
        paragraphs: [
          { text: `"${slide.quote.text}"`, fontFace: palette.headFontFace, fontSizePt: bodyPt + 4, color: fg, italic: true, lineSpacingPct: 130 }
        ],
        valign: 'ctr'
      }),
      buildTextBoxXml({
        shapeId: nextId(),
        name: 'quote-attribution',
        rect: { x: sx(1.3), y: 5.3, w: sx(10.8), h: 0.6 },
        paragraphs: [
          { text: [slide.quote.attribution, slide.quote.role].filter(Boolean).join(' - '), fontFace: palette.bodyFontFace, fontSizePt: 15, color: accent, bold: true }
        ]
      })
    )
    return
  }

  const numbered = slide.layout === 'agenda'
  const bodyW = ctx.hasMedia ? sx(6.6) : sx(11.8)
  shapes.push(
    buildTextBoxXml({
      shapeId: nextId(),
      name: 'slide-body',
      rect: { x: sx(0.72), y: contentY, w: bodyW, h: 4.95 },
      paragraphs: makeBulletParagraphs(slide.bullets ?? [], palette.bodyFontFace, bodyPt, fg, compact, numbered),
      fillHex: slide.layout === 'summary' ? palette.surface : undefined,
      borderHex: slide.layout === 'summary' ? palette.border : undefined,
      rounded: slide.layout === 'summary',
      padIn: 0.18
    })
  )
  if (ctx.hasMedia) {
    ctx.attachMediaInRect({ x: sx(7.6), y: contentY, w: sx(4.9), h: 4.95 })
  }
}
