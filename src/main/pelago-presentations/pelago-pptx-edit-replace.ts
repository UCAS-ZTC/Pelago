// Cross-run text replacement for .pptx across textboxes, tables, grouped shapes, and notes pages.
import { clipText } from '../pelago-office-files/pelago-docx-text-match'
import {
  applySpanEdits,
  findDirectChildSpans,
  type XmlTextEdit
} from '../pelago-office-files/pelago-docx-xml-span'
import { escapeOfficeXml, OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import type { PptxPackage } from './pelago-pptx-edit-package'
import {
  buildDrawingRunsXml,
  indexSlideTextParagraphs,
  type PptxIndexedParagraph
} from './pelago-pptx-edit-text'

function replaceRunsInDrawingParagraph(
  xml: string,
  para: PptxIndexedParagraph,
  matches: readonly { start: number; end: number }[],
  replacementText: string
): XmlTextEdit {
  const pieceMap = new Map(para.pieces.map((p) => [p.xmlStart, p]))
  const children = findDirectChildSpans(xml, para.span.openEnd, para.span.closeStart)
  const out: string[] = []
  let hasInlineChild = false

  for (const child of children) {
    if (child.localName === 'pPr' || child.localName === 'endParaRPr') {
      continue
    }
    const piece = pieceMap.get(child.start)
    if (!piece) {
      out.push(xml.slice(child.start, child.end))
      hasInlineChild = true
      continue
    }
    const overlapping = matches.filter((m) => m.start < piece.textEnd && m.end > piece.textStart)
    if (overlapping.length === 0) {
      out.push(xml.slice(child.start, child.end))
      hasInlineChild = true
      continue
    }
    if (
      piece.kind === 'fld' &&
      overlapping.every((m) => m.start >= piece.textStart && m.end <= piece.textEnd)
    ) {
      let nextText = ''
      let cur = piece.textStart
      for (const m of overlapping) {
        if (m.start > cur) {
          nextText += piece.text.slice(cur - piece.textStart, m.start - piece.textStart)
        }
        nextText += replacementText
        cur = m.end
      }
      if (cur < piece.textEnd) {
        nextText += piece.text.slice(cur - piece.textStart)
      }
      const tSpan = findDirectChildSpans(xml, child.openEnd, child.closeStart).find(
        (c) => c.localName === 't'
      )
      if (tSpan) {
        out.push(
          `${xml.slice(child.start, tSpan.start)}<a:t>${escapeOfficeXml(nextText)}</a:t>${xml.slice(tSpan.end, child.end)}`
        )
        hasInlineChild = true
        continue
      }
    }

    let cur = piece.textStart
    for (const m of overlapping) {
      if (m.end <= cur || m.start >= piece.textEnd) {
        continue
      }
      if (m.start > cur) {
        const prefix = piece.text.slice(cur - piece.textStart, m.start - piece.textStart)
        if (prefix) {
          out.push(buildDrawingRunsXml(prefix, piece.rPrXml))
          hasInlineChild = true
        }
      }
      if (m.start >= piece.textStart && m.start < piece.textEnd) {
        const matchRPr =
          piece.rPrXml ||
          para.pieces.find((p) => p.textEnd > m.start && p.textStart < m.end && p.rPrXml)?.rPrXml ||
          ''
        if (replacementText.length > 0) {
          out.push(buildDrawingRunsXml(replacementText, matchRPr))
          hasInlineChild = true
        }
      }
      cur = Math.min(piece.textEnd, m.end)
    }
    if (cur < piece.textEnd) {
      const suffix = piece.text.slice(cur - piece.textStart)
      if (suffix) {
        out.push(buildDrawingRunsXml(suffix, piece.rPrXml))
        hasInlineChild = true
      }
    }
  }

  const endRPr = para.endParaRPrXml || (!hasInlineChild ? '<a:endParaRPr lang="en-US"/>' : '')
  const openTag = xml.slice(para.span.start, para.span.openEnd)
  return {
    start: para.span.start,
    end: para.span.end,
    replacement: `${openTag}${para.pPrXml}${out.join('')}${endRPr}</${para.span.tagName}>`
  }
}

function closestSnippets(paragraphs: readonly PptxIndexedParagraph[], query: string): string[] {
  const qNorm = query.trim().toLowerCase()
  const scored: { score: number; label: string }[] = []
  for (const p of paragraphs) {
    const clean = p.text.replace(/\s+/g, ' ').trim()
    if (!clean) {
      continue
    }
    const low = clean.toLowerCase()
    let score = 0
    if (qNorm && low.includes(qNorm)) {
      score = 0.95
    } else if (qNorm.length >= 2) {
      let hits = 0
      const limit = Math.min(qNorm.length - 1, 40)
      for (let i = 0; i < limit; i += 1) {
        if (low.includes(qNorm.slice(i, i + 2))) {
          hits += 1
        }
      }
      score = hits / limit
    }
    if (score > 0.15) {
      scored.push({ score, label: `${p.location}: "${clipText(clean, 80)}"` })
    }
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, 3).map((s) => s.label)
}

/** Replaces text across runs inside slide textboxes, tables, group shapes, and notes pages. */
export function applyPptxReplace(
  pkg: PptxPackage,
  changeNumber: number,
  op: { slide?: number; replace: string; with: string; all?: boolean }
): string {
  if (!op.replace) {
    throw new OfficeInputError(`Change #${changeNumber} (replace): "replace" cannot be empty.`)
  }
  const targetSlides =
    op.slide !== undefined ? [pkg.getSlide(op.slide, changeNumber, 'replace')] : pkg.listSlides()
  const parts: { path: string; slideNum: number; isNotes: boolean; xml: string }[] = []
  for (const s of targetSlides) {
    parts.push({ path: s.partPath, slideNum: s.slideNumber, isNotes: false, xml: pkg.readXml(s.partPath) ?? '' })
    const notesPath = pkg.resolveSlideNotesPath(s.partPath)
    if (notesPath) {
      parts.push({ path: notesPath, slideNum: s.slideNumber, isNotes: true, xml: pkg.readXml(notesPath) ?? '' })
    }
  }

  const allParas: PptxIndexedParagraph[] = []
  const hits: { partIdx: number; para: PptxIndexedParagraph; start: number; end: number }[] = []
  for (let pIdx = 0; pIdx < parts.length; pIdx += 1) {
    const part = parts[pIdx]!
    const paras = indexSlideTextParagraphs(part.xml, part.path, part.slideNum, part.isNotes)
    allParas.push(...paras)
    for (const para of paras) {
      let from = 0
      while (from <= para.text.length) {
        const idx = para.text.indexOf(op.replace, from)
        if (idx === -1) {
          break
        }
        hits.push({ partIdx: pIdx, para, start: idx, end: idx + op.replace.length })
        from = idx + op.replace.length
      }
    }
  }

  const scopeDesc = op.slide !== undefined ? `slide ${op.slide}` : 'the presentation'
  if (hits.length === 0) {
    const near = closestSnippets(allParas, op.replace)
    const hint = near.length > 0 ? ` Closest text: ${near.join('; ')}.` : ''
    throw new OfficeInputError(
      `Change #${changeNumber} (replace): could not find "${clipText(op.replace, 60)}" in ${scopeDesc}.${hint}`
    )
  }
  if (hits.length > 1 && op.all !== true) {
    const locs = hits
      .slice(0, 10)
      .map((h, i) => `${i + 1}. ${h.para.location}: "${clipText(h.para.text, 70)}"`)
      .join('\n')
    const extra = hits.length > 10 ? `\n(+${hits.length - 10} more)` : ''
    throw new OfficeInputError(
      `Change #${changeNumber} (replace): found ${hits.length} matches for "${clipText(op.replace, 60)}" in ${scopeDesc} and "all" is not true. Nothing was changed.\n${locs}${extra}\nPass "all": true to replace all, specify "slide", or include more surrounding words.`
    )
  }

  const hitsByPara = new Map<PptxIndexedParagraph, { partIdx: number; matches: { start: number; end: number }[] }>()
  for (const h of hits) {
    const bucket = hitsByPara.get(h.para)
    if (bucket) {
      bucket.matches.push({ start: h.start, end: h.end })
    } else {
      hitsByPara.set(h.para, { partIdx: h.partIdx, matches: [{ start: h.start, end: h.end }] })
    }
  }
  const editsByPart = new Map<number, XmlTextEdit[]>()
  for (const [para, { partIdx, matches }] of hitsByPara) {
    const list = editsByPart.get(partIdx) ?? []
    list.push(replaceRunsInDrawingParagraph(parts[partIdx]!.xml, para, matches, op.with))
    editsByPart.set(partIdx, list)
  }
  for (const [partIdx, edits] of editsByPart) {
    pkg.writeXml(parts[partIdx]!.path, applySpanEdits(parts[partIdx]!.xml, edits))
  }
  const where = hits.length === 1 ? ` (${hits[0]!.para.location})` : ` (${hits.length} places)`
  return `Replaced "${clipText(op.replace)}" -> "${clipText(op.with)}"${where}`
}
