// DrawingML <p:txBody> paragraph/run XML builders and list and formatting template extractor.
import { decodeXmlEntities } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { findDirectChildSpans, type XmlSpan } from '../pelago-office-files/pelago-docx-xml-span'
import { escapeOfficeXml } from '../pelago-office-files/pelago-office-xml'

export type DrawingParagraphTemplate = {
  pPrXml: string
  rPrXml: string
  endParaRPrXml: string
}

/** Builds DrawingML `<a:r>` / `<a:br>` XML inheriting `rPrXml` (never emits invalid `xml:space` on `<a:t>`). */
export function buildDrawingRunsXml(text: string, rPrXml: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const chunks: string[] = []
  for (let i = 0; i < lines.length; i += 1) {
    if (i > 0) {
      chunks.push(rPrXml ? `<a:br>${rPrXml}</a:br>` : '<a:br/>')
    }
    const line = lines[i]!
    if (line.length > 0) {
      chunks.push(`<a:r>${rPrXml}<a:t>${escapeOfficeXml(line)}</a:t></a:r>`)
    }
  }
  return chunks.join('')
}

/** Builds one DrawingML `<a:p>` preserving paragraph properties, run properties, and trailing `endParaRPr`. */
export function buildDrawingParagraphXml(
  text: string,
  template: DrawingParagraphTemplate
): string {
  const runs = text.length > 0 ? buildDrawingRunsXml(text, template.rPrXml) : ''
  const endRPr =
    template.endParaRPrXml || (runs.length === 0 ? '<a:endParaRPr lang="en-US"/>' : '')
  return `<a:p>${template.pPrXml}${runs}${endRPr}</a:p>`
}

function endParaRPrToRPr(endParaRPrXml: string): string {
  if (!endParaRPrXml) {
    return ''
  }
  return endParaRPrXml
    .replace(/^<([a-z0-9_-]+:)?endParaRPr\b/i, '<a:rPr')
    .replace(/<\/([a-z0-9_-]+:)?endParaRPr>$/i, '</a:rPr>')
}

/** Extracts formatting template from the first non-empty (or first) `<a:p>` inside a `txBody`. */
export function extractTxBodyTemplate(
  xml: string,
  txBodySpan: XmlSpan,
  preferBulleted = false
): DrawingParagraphTemplate {
  const paras = findDirectChildSpans(xml, txBodySpan.openEnd, txBodySpan.closeStart).filter(
    (c) => c.localName === 'p'
  )
  if (paras.length === 0) {
    return { pPrXml: '', rPrXml: '', endParaRPrXml: '' }
  }
  const inspected = paras.map((p) => inspectParagraph(xml, p))
  const chosen =
    (preferBulleted ? inspected.find((p) => p.hasText && p.hasExplicitBullet) : undefined) ??
    inspected.find((p) => p.hasText) ??
    inspected[0]!
  return { pPrXml: chosen.pPrXml, rPrXml: chosen.rPrXml, endParaRPrXml: chosen.endParaRPrXml }
}

function inspectParagraph(xml: string, p: XmlSpan) {
  const children = findDirectChildSpans(xml, p.openEnd, p.closeStart)
  const pPr = children.find((c) => c.localName === 'pPr')
  const pPrXml = pPr ? xml.slice(pPr.start, pPr.end) : ''
  const endPara = children.find((c) => c.localName === 'endParaRPr')
  const endParaRPrXml = endPara ? xml.slice(endPara.start, endPara.end) : ''
  let rPrXml = ''
  let longest = 0
  let hasText = false
  let text = ''
  for (const c of children) {
    if (c.localName === 'r' || c.localName === 'fld') {
      const sub = findDirectChildSpans(xml, c.openEnd, c.closeStart)
      const t = sub.find((s) => s.localName === 't')
      const txt = t && !t.selfClosing ? decodeXmlEntities(xml.slice(t.openEnd, t.closeStart)) : ''
      text += txt
      if (txt.trim().length > 0) {
        hasText = true
      }
      const rPr = sub.find((s) => s.localName === 'rPr')
      // The look of the longest piece, not of a bold or red word that happens to stand first.
      if (rPr && (!rPrXml || txt.length > longest)) {
        rPrXml = xml.slice(rPr.start, rPr.end)
        longest = txt.length
      }
    } else if (c.localName === 'br') {
      text += '\n'
    }
  }
  const hasExplicitBullet =
    pPrXml.includes('buChar') || pPrXml.includes('buAutoNum') || pPrXml.includes('buBlip')
  return {
    pPrXml,
    rPrXml: rPrXml || endParaRPrToRPr(endParaRPrXml),
    endParaRPrXml,
    text,
    hasText,
    hasExplicitBullet
  }
}

/** The new paragraphs of a list. A line that stays as it was keeps its own XML, with every bold or red word in it; a
 *  changed line takes the look of the line it stands for, a new one the look of the list. */
export function buildListParagraphsXml(
  xml: string,
  txBodySpan: XmlSpan,
  items: readonly string[]
): string {
  const old = findDirectChildSpans(xml, txBodySpan.openEnd, txBodySpan.closeStart)
    .filter((child) => child.localName === 'p')
    .map((span) => ({ span, look: inspectParagraph(xml, span), used: false }))
  const listLook = extractTxBodyTemplate(xml, txBodySpan, true)
  const kept = items.map((item) => {
    const same = old.find((p) => !p.used && p.look.hasText && p.look.text.trim() === item.trim())
    if (same) {
      same.used = true
    }
    return same
  })
  return items
    .map((item, i) => {
      const same = kept[i]
      if (same) {
        return xml.slice(same.span.start, same.span.end)
      }
      const before = old[i]
      return buildDrawingParagraphXml(
        item,
        before && !before.used && before.look.hasText ? before.look : listLook
      )
    })
    .join('')
}

/** Replaces all `<a:p>` elements inside a `txBody` span while keeping `<a:bodyPr>` and `<a:lstStyle>` intact. */
export function replaceTxBodyParagraphs(
  xml: string,
  txBodySpan: XmlSpan,
  newParagraphsXml: string
): string {
  if (txBodySpan.selfClosing) {
    const expanded = `<${txBodySpan.tagName}${txBodySpan.attrs}><a:bodyPr/><a:lstStyle/>${newParagraphsXml}</${txBodySpan.tagName}>`
    return xml.slice(0, txBodySpan.start) + expanded + xml.slice(txBodySpan.end)
  }
  const children = findDirectChildSpans(xml, txBodySpan.openEnd, txBodySpan.closeStart)
  const firstP = children.find((c) => c.localName === 'p')
  const lastP = children.toReversed().find((c) => c.localName === 'p')
  if (firstP && lastP) {
    return xml.slice(0, firstP.start) + newParagraphsXml + xml.slice(lastP.end)
  }
  return xml.slice(0, txBodySpan.closeStart) + newParagraphsXml + xml.slice(txBodySpan.closeStart)
}
