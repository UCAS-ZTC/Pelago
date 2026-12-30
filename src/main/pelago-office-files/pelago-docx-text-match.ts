// Text matching, closest-paragraph suggestions, and inline **bold** run builders for Word edits.
import type { IndexedParagraph } from './pelago-docx-paragraphs'
import { RPR_ORDER, upsertOrderedChild } from './pelago-docx-xml-mutate'
import { escapeOfficeXml } from './pelago-office-xml'

export type BoldSegment = { text: string; bold: boolean }

export function clipText(raw: string, max = 50): string {
  const flat = raw.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}\u2026` : flat
}

export function parseBoldSegments(raw: string): BoldSegment[] {
  const out: BoldSegment[] = []
  let pos = 0
  while (pos < raw.length) {
    const open = raw.indexOf('**', pos)
    if (open === -1) {
      out.push({ text: raw.slice(pos), bold: false })
      break
    }
    const close = raw.indexOf('**', open + 2)
    if (close === -1) {
      out.push({ text: raw.slice(pos), bold: false })
      break
    }
    if (open > pos) {
      out.push({ text: raw.slice(pos, open), bold: false })
    }
    const inner = raw.slice(open + 2, close)
    out.push(inner.length > 0 ? { text: inner, bold: true } : { text: '****', bold: false })
    pos = close + 2
  }
  return out.length > 0 ? out : [{ text: '', bold: false }]
}

export function withBoldRPr(baseRPrXml: string): string {
  if (!baseRPrXml) {
    return '<w:rPr><w:b/><w:bCs/></w:rPr>'
  }
  let next = upsertOrderedChild(baseRPrXml, 'w:rPr', 'b', '<w:b/>', RPR_ORDER)
  next = upsertOrderedChild(next, 'w:rPr', 'bCs', '<w:bCs/>', RPR_ORDER)
  return next
}

export function buildRunBodyXml(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/([\n\t])/)
    .map((part) =>
      part === '\n'
        ? '<w:br/>'
        : part === '\t'
          ? '<w:tab/>'
          : part
            ? `<w:t xml:space="preserve">${escapeOfficeXml(part)}</w:t>`
            : ''
    )
    .join('')
}

export function buildStyledRunsXml(segments: readonly BoldSegment[], baseRPrXml: string): string {
  return segments
    .map((seg) => {
      const body = buildRunBodyXml(seg.text)
      if (!body) {
        return ''
      }
      const rPr = seg.bold ? withBoldRPr(baseRPrXml) : baseRPrXml
      return `<w:r>${rPr}${body}</w:r>`
    })
    .join('')
}

function bigrams(s: string): Set<string> {
  const norm = s.toLowerCase().replace(/\s+/g, '')
  const set = new Set<string>()
  if (norm.length <= 1) {
    if (norm) {
      set.add(norm)
    }
    return set
  }
  for (let i = 0; i < norm.length - 1; i += 1) {
    set.add(norm.slice(i, i + 2))
  }
  return set
}

/** Returns up to `limit` closest non-empty paragraph snippets to help fix a missed target string. */
export function findClosestParagraphSnippets(
  paragraphs: readonly IndexedParagraph[],
  query: string,
  limit = 3
): string[] {
  const qNorm = query.trim().toLowerCase().replace(/\s+/g, ' ')
  const qBi = bigrams(query)
  const scored: { text: string; location: string; score: number }[] = []
  for (const p of paragraphs) {
    const clean = p.text.replace(/\s+/g, ' ').trim()
    if (!clean) {
      continue
    }
    const cNorm = clean.toLowerCase()
    let score = 0
    if (qNorm && cNorm.includes(qNorm)) {
      score = 0.95
    } else if (qNorm && qNorm.includes(cNorm) && cNorm.length >= 2) {
      score = 0.85
    } else if (qBi.size > 0) {
      const cBi = bigrams(clean)
      let hits = 0
      for (const b of qBi) {
        if (cBi.has(b)) {
          hits += 1
        }
      }
      score = (2 * hits) / (qBi.size + cBi.size)
    }
    if (score > 0.1) {
      scored.push({ text: clean, location: p.location, score })
    }
  }
  scored.sort((a, b) => b.score - a.score)
  return scored.slice(0, limit).map((item) => `${item.location}: "${clipText(item.text, 90)}"`)
}
