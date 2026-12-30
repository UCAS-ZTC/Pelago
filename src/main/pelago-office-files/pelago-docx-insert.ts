// Inserts Markdown blocks after a target paragraph (or at start/end), reusing create_document's converter.
import {
  DEFAULT_MARGIN,
  DEFAULT_PAGE_H,
  DEFAULT_PAGE_W,
  parseSectGeometry
} from '../pelago-grounding/pelago-docx-layout'
import { DocxBodyWriter } from './pelago-docx-body'
import type { DocxImageAsset } from './pelago-docx-image-codec'
import {
  findMaxExistingDocPrId,
  remapFragmentNumbering,
  resolveAndEnsureFragmentStyles
} from './pelago-docx-insert-resources'
import { OFFICE_REL_NS, type DocxPackage } from './pelago-docx-package'
import { indexPartParagraphs } from './pelago-docx-paragraphs'
import { clipText, findClosestParagraphSnippets } from './pelago-docx-text-match'
import { parseDocxMarkdown, type ParsedDocxMarkdown } from './pelago-docx-writer'
import { ensureRootNamespaces } from './pelago-docx-xml-mutate'
import { findDirectChildSpans, findElementSpans } from './pelago-docx-xml-span'
import { OfficeInputError } from './pelago-office-xml'

/** Parses insert_after Markdown while keeping a leading `---` as an ordinary horizontal rule. */
export function parseInsertMarkdown(raw: string): ParsedDocxMarkdown {
  const safe = raw.replace(/^\uFEFF/, '')
  const body = /^---[ \t]*(?:\r?\n|$)/.test(safe) ? `\n${safe}` : safe
  return parseDocxMarkdown(body)
}

export function applyDocxInsertAfter(
  pkg: DocxPackage,
  changeNumber: number,
  op: { insert_after: string; markdown: string },
  loadedImages: ReadonlyMap<string, DocxImageAsset>
): string {
  if (!op.markdown.trim()) {
    throw new OfficeInputError(`Change #${changeNumber} (insert_after): "markdown" cannot be empty.`)
  }
  let docXml = pkg.readXml(pkg.mainPartPath) ?? ''
  const bodySpan = findElementSpans(docXml, new Set(['body']))[0]
  if (!bodySpan) {
    throw new OfficeInputError(`Change #${changeNumber} (insert_after): document has no <w:body>.`)
  }
  const bodyChildren = findDirectChildSpans(docXml, bodySpan.openEnd, bodySpan.closeStart)
  const trailingSectPr = bodyChildren.toReversed().find((c) => c.localName === 'sectPr')
  const geo = trailingSectPr
    ? parseSectGeometry(docXml.slice(trailingSectPr.openEnd, trailingSectPr.closeStart))
    : { w: DEFAULT_PAGE_W, h: DEFAULT_PAGE_H, top: DEFAULT_MARGIN, bottom: DEFAULT_MARGIN, left: DEFAULT_MARGIN, right: DEFAULT_MARGIN }

  let insertAt: number
  let whereLabel: string
  let contentWidth = Math.max(2_880, geo.w - geo.left - geo.right)
  const contentHeight = Math.max(2_880, geo.h - geo.top - geo.bottom)

  if (op.insert_after === 'start') {
    insertAt = bodySpan.openEnd
    whereLabel = 'start of document'
  } else if (op.insert_after === 'end') {
    insertAt = trailingSectPr ? trailingSectPr.start : bodySpan.closeStart
    whereLabel = 'end of document'
  } else {
    const paragraphs = indexPartParagraphs(docXml, pkg.mainPartPath, 'body')
    const matched = paragraphs.filter((p) => p.text.includes(op.insert_after))
    if (matched.length === 0) {
      const closest = findClosestParagraphSnippets(paragraphs, op.insert_after)
      const hint = closest.length > 0 ? ` Closest text in file: ${closest.join('; ')}.` : ''
      throw new OfficeInputError(
        `Change #${changeNumber} (insert_after): could not find "${clipText(op.insert_after, 60)}" in the document.${hint}`
      )
    }
    if (matched.length > 1) {
      const locs = matched
        .slice(0, 10)
        .map((m, i) => `${i + 1}. ${m.location}: "${clipText(m.text, 70)}"`)
        .join('\n')
      throw new OfficeInputError(
        `Change #${changeNumber} (insert_after): "${clipText(op.insert_after, 60)}" matched ${matched.length} paragraphs; insert_after requires a unique match. Nothing was changed.\n${locs}`
      )
    }
    const target = matched[0]!
    insertAt = (target.enclosingSingleParaSdt ?? target.span).end
    whereLabel = `after ${target.location}`
    if (target.cellWidthTwips) {
      contentWidth = Math.max(1_440, target.cellWidthTwips - 216)
    }
  }

  const parsed = parseInsertMarkdown(op.markdown)
  const writer = new DocxBodyWriter(parsed.definitions, {
    contentWidth,
    contentHeight,
    images: loadedImages,
    imageSizes: parsed.imageSizes
  })
  let fragment = writer.blocks(parsed.root.children)
  if (!fragment) {
    throw new OfficeInputError(
      `Change #${changeNumber} (insert_after): Markdown produced no insertable Word content.`
    )
  }

  const mediaRelMap = new Map<string, string>()
  for (const media of writer.mediaParts) {
    const oldTarget = media.path.replace(/^word\//i, '')
    const allocated = pkg.allocateMediaPath(media.ext)
    pkg.writeBytes(allocated.partPath, media.bytes)
    pkg.ensureDefaultContentType(media.ext, media.ext === 'png' ? 'image/png' : 'image/jpeg')
    mediaRelMap.set(oldTarget, allocated.relTarget)
  }
  const relIdMap = new Map<string, string>()
  for (const rel of writer.inline.relationships) {
    const freshId = pkg.addPartRel(pkg.mainPartPath, {
      type: rel.type,
      target: mediaRelMap.get(rel.target) ?? rel.target,
      external: rel.external
    })
    relIdMap.set(rel.id, freshId)
  }
  if (relIdMap.size > 0) {
    fragment = fragment.replace(/\br:(id|embed)="([^"]+)"/g, (full, attr: string, oldId: string) => {
      const fresh = relIdMap.get(oldId)
      return fresh ? `r:${attr}="${fresh}"` : full
    })
  }
  if (writer.images > 0) {
    const offset = findMaxExistingDocPrId(docXml)
    if (offset > 0) {
      fragment = fragment.replace(/<(wp:docPr|pic:cNvPr) id="(\d+)"/g, (_m, tag: string, id: string) =>
        `<${tag} id="${Number.parseInt(id, 10) + offset}"`
      )
    }
  }

  fragment = remapFragmentNumbering(pkg, fragment, writer.numberedLists)
  fragment = resolveAndEnsureFragmentStyles(pkg, fragment)

  docXml = `${docXml.slice(0, insertAt)}${fragment}${docXml.slice(insertAt)}`
  if (relIdMap.size > 0) {
    docXml = ensureRootNamespaces(docXml, 'document', { r: OFFICE_REL_NS })
  }
  if (fragment.includes('<w14:checkbox>')) {
    docXml = ensureRootNamespaces(
      docXml,
      'document',
      { w14: 'http://schemas.microsoft.com/office/word/2010/wordml' },
      'w14'
    )
  }
  pkg.writeXml(pkg.mainPartPath, docXml)

  return `Inserted ${whereLabel}: "${clipText(writer.inline.plainText) || '(block)'}"`
}
