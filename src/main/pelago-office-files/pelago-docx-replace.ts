// Cross-run text replacement (preserving first-character formatting, supporting **bold** in `with`).
import { PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES } from '../pelago-grounding/pelago-ooxml-zip'
import type { DocxPackage } from './pelago-docx-package'
import {
  indexPartParagraphs,
  type IndexedParagraph,
  type RunTextPiece
} from './pelago-docx-paragraphs'
import {
  buildRunBodyXml,
  buildStyledRunsXml,
  clipText,
  findClosestParagraphSnippets,
  parseBoldSegments,
  type BoldSegment
} from './pelago-docx-text-match'
import { changedPieces } from './pelago-docx-text-diff'
import { applySpanEdits, findDirectChildSpans, type XmlTextEdit } from './pelago-docx-xml-span'
import { OfficeInputError } from './pelago-office-xml'

type ReplacedPiece = { start: number; end: number; segments: readonly BoldSegment[] }

function replaceRunsInParagraph(
  xml: string,
  para: IndexedParagraph,
  matches: readonly ReplacedPiece[]
): XmlTextEdit[] {
  const edits: XmlTextEdit[] = []
  const byRun = new Map<string, { runStart: number; runEnd: number; rPrXml: string; pieces: RunTextPiece[] }>()
  for (const piece of para.pieces) {
    const key = `${piece.runStart}:${piece.runEnd}`
    const existing = byRun.get(key)
    if (existing) {
      existing.pieces.push(piece)
    } else {
      byRun.set(key, {
        runStart: piece.runStart,
        runEnd: piece.runEnd,
        rPrXml: piece.rPrXml,
        pieces: [piece]
      })
    }
  }

  for (const run of byRun.values()) {
    const runTextStart = run.pieces[0]!.textStart
    const runTextEnd = run.pieces.at(-1)!.textEnd
    const overlapping = matches.filter((m) => m.start < runTextEnd && m.end > runTextStart)
    if (overlapping.length === 0) {
      continue
    }
    const runInnerChildren = findDirectChildSpans(
      xml,
      xml.indexOf('>', run.runStart) + 1,
      xml.lastIndexOf('</', run.runEnd)
    )
    const pieceMap = new Map<number, RunTextPiece>()
    for (const piece of run.pieces) {
      pieceMap.set(piece.xmlStart, piece)
    }

    const outRuns: string[] = []
    let currentContent: string[] = []
    let pendingText = ''
    const flushText = (): void => {
      const body = pendingText ? buildRunBodyXml(pendingText) : ''
      if (body) {
        currentContent.push(body)
      }
      pendingText = ''
    }
    const flushCurrent = (): void => {
      flushText()
      if (currentContent.length > 0) {
        outRuns.push(`<w:r>${run.rPrXml}${currentContent.join('')}</w:r>`)
        currentContent = []
      }
    }

    for (const child of runInnerChildren) {
      if (child.localName === 'rPr') {
        continue
      }
      const piece = pieceMap.get(child.start)
      if (!piece) {
        flushText()
        currentContent.push(xml.slice(child.start, child.end))
        continue
      }
      let cursor = piece.textStart
      for (const match of overlapping) {
        if (match.end <= cursor || match.start >= piece.textEnd) {
          continue
        }
        if (match.start > cursor) {
          const prefix = piece.text.slice(cursor - piece.textStart, match.start - piece.textStart)
          pendingText += prefix
        }
        if (match.start >= piece.textStart && match.start < piece.textEnd) {
          const { segments } = match
          const isSimple = segments.length === 1 && !segments[0]!.bold
          if (isSimple) {
            pendingText += segments[0]!.text
          } else {
            flushCurrent()
            const styled = buildStyledRunsXml(segments, run.rPrXml)
            if (styled) {
              outRuns.push(styled)
            }
          }
        }
        cursor = Math.min(piece.textEnd, match.end)
      }
      if (cursor < piece.textEnd) {
        const suffix = piece.text.slice(cursor - piece.textStart)
        pendingText += suffix
      }
    }
    flushCurrent()
    edits.push({ start: run.runStart, end: run.runEnd, replacement: outRuns.join('') })
  }
  return edits
}

export function applyDocxReplace(
  pkg: DocxPackage,
  changeNumber: number,
  op: { replace: string; with: string; all?: boolean }
): string {
  if (!op.replace) {
    throw new OfficeInputError(`Change #${changeNumber} (replace): "replace" cannot be empty.`)
  }
  const parts: { path: string; kind: 'body' | 'header' | 'footer'; xml: string }[] = [
    { path: pkg.mainPartPath, kind: 'body', xml: pkg.readXml(pkg.mainPartPath) ?? '' },
    ...pkg.listHeaderFooterParts('header').map((path) => ({
      path,
      kind: 'header' as const,
      xml: pkg.readXml(path) ?? ''
    })),
    ...pkg.listHeaderFooterParts('footer').map((path) => ({
      path,
      kind: 'footer' as const,
      xml: pkg.readXml(path) ?? ''
    }))
  ]

  const allParagraphs: IndexedParagraph[] = []
  const hits: { partIndex: number; para: IndexedParagraph; start: number; end: number }[] = []

  for (let pIdx = 0; pIdx < parts.length; pIdx += 1) {
    const part = parts[pIdx]!
    const paragraphs = indexPartParagraphs(part.xml, part.path, part.kind)
    allParagraphs.push(...paragraphs)
    for (const para of paragraphs) {
      let searchFrom = 0
      while (searchFrom <= para.text.length) {
        const found = para.text.indexOf(op.replace, searchFrom)
        if (found === -1) {
          break
        }
        hits.push({ partIndex: pIdx, para, start: found, end: found + op.replace.length })
        searchFrom = found + op.replace.length
      }
    }
  }

  if (hits.length === 0) {
    const closest = findClosestParagraphSnippets(allParagraphs, op.replace)
    const hint = closest.length > 0 ? ` Closest text in file: ${closest.join('; ')}.` : ''
    throw new OfficeInputError(
      `Change #${changeNumber} (replace): could not find "${clipText(op.replace, 60)}" in the document.${hint}`
    )
  }
  if (hits.length > 1 && op.all !== true) {
    const locations = hits
      .slice(0, 10)
      .map((hit, i) => `${i + 1}. ${hit.para.location}: "${clipText(hit.para.text, 70)}"`)
      .join('\n')
    const extra = hits.length > 10 ? `\n(+${hits.length - 10} more)` : ''
    throw new OfficeInputError(
      `Change #${changeNumber} (replace): found ${hits.length} matches for "${clipText(op.replace, 60)}" and "all" is not true. Nothing was changed.\n${locations}${extra}\nPass "all": true to replace all, or include more surrounding words to match one place.`
    )
  }

  const segments = parseBoldSegments(op.with)
  const isPlain = segments.every(({ bold }) => !bold)
  const pieces = isPlain ? changedPieces(op.replace, segments.map(({ text }) => text).join('')) : null
  const replacedAt = (start: number, end: number): ReplacedPiece[] =>
    pieces?.map((piece) => ({
      start: start + piece.start,
      end: start + piece.end,
      segments: [{ text: piece.text, bold: false }]
    })) ?? [{ start, end, segments }]
  const hitCountByPart = new Map<number, number>()
  for (const hit of hits) {
    hitCountByPart.set(hit.partIndex, (hitCountByPart.get(hit.partIndex) ?? 0) + 1)
  }
  const perHitGrowth = Math.max(0, Buffer.byteLength(op.with, 'utf8') - Buffer.byteLength(op.replace, 'utf8'))
  for (const [partIndex, count] of hitCountByPart) {
    const projected = Buffer.byteLength(parts[partIndex]!.xml, 'utf8') + count * perHitGrowth
    if (projected > PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES) {
      throw new OfficeInputError(
        `Change #${changeNumber} (replace): replacement would exceed the ${PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES} byte document part size limit.`
      )
    }
  }
  const editsByPart = new Map<number, XmlTextEdit[]>()
  const hitsByPara = new Map<IndexedParagraph, { partIndex: number; matches: ReplacedPiece[] }>()
  for (const hit of hits) {
    const bucket = hitsByPara.get(hit.para)
    if (bucket) {
      bucket.matches.push(...replacedAt(hit.start, hit.end))
    } else {
      hitsByPara.set(hit.para, { partIndex: hit.partIndex, matches: replacedAt(hit.start, hit.end) })
    }
  }

  for (const [para, { partIndex, matches }] of hitsByPara) {
    const list = editsByPart.get(partIndex) ?? []
    list.push(...replaceRunsInParagraph(parts[partIndex]!.xml, para, matches))
    editsByPart.set(partIndex, list)
  }
  for (const [partIndex, edits] of editsByPart) {
    pkg.writeXml(parts[partIndex]!.path, applySpanEdits(parts[partIndex]!.xml, edits))
  }

  const where = hits.length === 1 ? ` (${hits[0]!.para.location})` : ` (${hits.length} places)`
  return `Replaced "${clipText(op.replace)}" -> "${clipText(op.with)}"${where}`
}
