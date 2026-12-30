// Unique paragraph or table-row deletion while preserving Word section breaks and OOXML container invariants.
import type { DocxPackage } from './pelago-docx-package'
import { indexPartParagraphs, type IndexedParagraph } from './pelago-docx-paragraphs'
import { clipText, findClosestParagraphSnippets } from './pelago-docx-text-match'
import { applySpanEdits, findDirectChildSpans } from './pelago-docx-xml-span'
import { OfficeInputError } from './pelago-office-xml'

export function applyDocxDelete(
  pkg: DocxPackage,
  changeNumber: number,
  targetText: string
): string {
  if (!targetText.trim()) {
    throw new OfficeInputError(`Change #${changeNumber} (delete): "delete" text cannot be empty.`)
  }
  const docXml = pkg.readXml(pkg.mainPartPath) ?? ''
  const paragraphs = indexPartParagraphs(docXml, pkg.mainPartPath, 'body')

  type DeleteTarget = {
    kind: 'row' | 'paragraph'
    para: IndexedParagraph
    start: number
    end: number
    replacement: string
  }
  const seenUnits = new Set<string>()
  const matches: DeleteTarget[] = []

  for (const para of paragraphs) {
    if (!para.text.includes(targetText)) {
      continue
    }
    if (para.inTable && para.tableRowSpan && para.tableSpan) {
      const unitKey = `row:${para.tableRowSpan.start}:${para.tableRowSpan.end}`
      if (seenUnits.has(unitKey)) {
        continue
      }
      seenUnits.add(unitKey)
      if (para.tableRowCount <= 1) {
        // Removing the only row would leave an invalid empty <w:tbl>; remove the table (and keep <w:p/> if sole block).
        const keepEmptyPara =
          para.tableParentBlockCount <= 1 &&
          (para.tableParentKind === 'body' || para.tableParentKind === 'tc' || para.tableParentKind === 'txbx')
        matches.push({
          kind: 'row',
          para,
          start: para.tableSpan.start,
          end: para.tableSpan.end,
          replacement: keepEmptyPara ? '<w:p/>' : ''
        })
      } else {
        matches.push({
          kind: 'row',
          para,
          start: para.tableRowSpan.start,
          end: para.tableRowSpan.end,
          replacement: ''
        })
      }
    } else {
      const targetSpan = para.enclosingSingleParaSdt ?? para.span
      const unitKey = `p:${targetSpan.start}:${targetSpan.end}`
      if (seenUnits.has(unitKey)) {
        continue
      }
      seenUnits.add(unitKey)
      let replacement = ''
      // Preserve section break when deleting a paragraph carrying a section's <w:sectPr>.
      if (para.pPrSpan) {
        const sectPr = findDirectChildSpans(docXml, para.pPrSpan.openEnd, para.pPrSpan.closeStart).find(
          (c) => c.localName === 'sectPr'
        )
        if (sectPr) {
          replacement = `<w:p><w:pPr>${docXml.slice(sectPr.start, sectPr.end)}</w:pPr></w:p>`
        }
      }
      if (
        !replacement &&
        para.containerParagraphCount <= 1 &&
        (para.parentContainerKind === 'tc' ||
          para.parentContainerKind === 'txbx' ||
          para.parentContainerKind === 'body')
      ) {
        replacement = '<w:p/>'
      }
      matches.push({
        kind: 'paragraph',
        para,
        start: targetSpan.start,
        end: targetSpan.end,
        replacement
      })
    }
  }

  if (matches.length === 0) {
    const closest = findClosestParagraphSnippets(paragraphs, targetText)
    const hint = closest.length > 0 ? ` Closest text in file: ${closest.join('; ')}.` : ''
    throw new OfficeInputError(
      `Change #${changeNumber} (delete): could not find "${clipText(targetText, 60)}" in the document.${hint}`
    )
  }
  if (matches.length > 1) {
    const list = matches
      .slice(0, 10)
      .map((m, i) => `${i + 1}. ${m.para.location}: "${clipText(m.para.text, 70)}"`)
      .join('\n')
    throw new OfficeInputError(
      `Change #${changeNumber} (delete): "${clipText(targetText, 60)}" matched ${matches.length} places; delete requires a unique match. Nothing was changed.\n${list}`
    )
  }

  const chosen = matches[0]!
  pkg.writeXml(
    pkg.mainPartPath,
    applySpanEdits(docXml, [{ start: chosen.start, end: chosen.end, replacement: chosen.replacement }])
  )
  const noun = chosen.kind === 'row' ? 'table row' : 'paragraph'
  return `Deleted ${noun} (${chosen.para.location}): "${clipText(chosen.para.text)}" -> (removed)`
}
