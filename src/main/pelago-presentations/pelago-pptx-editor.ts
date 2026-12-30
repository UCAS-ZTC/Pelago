// Atomic, in-order editor for existing PowerPoint (.pptx) files retaining untouched parts byte-for-byte.
import { formatPptxDocumentMap, type PptxSlideSummary } from '../pelago-grounding/pelago-document-index'
import { decodeXmlEntities, scanXmlElements, stripXmlElements } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { extractPptxNotesLines } from '../pelago-grounding/pelago-pptx-notes-helper'
import { scanPptxSlideInventory } from '../pelago-grounding/pelago-pptx-slide-scan'
import type { DocxImageAsset } from '../pelago-office-files/pelago-docx-image-codec'
import { applyPptxAddPicture } from './pelago-pptx-edit-add-picture'
import { applyPptxAddSlide } from './pelago-pptx-edit-add-slide'
import { applyPptxChartEdit } from './pelago-pptx-edit-chart'
import { applyPptxSetBullets, applyPptxSetNotes, applyPptxSetTitle } from './pelago-pptx-edit-content'
import { PptxPackage, relsPathForPart } from './pelago-pptx-edit-package'
import {
  collectEditPresentationImagePaths,
  parseEditPresentationChanges,
  type PptxEditChange
} from './pelago-pptx-edit-parse'
import { applyPptxPictureChange } from './pelago-pptx-edit-pictures'
import { applyPptxReplace } from './pelago-pptx-edit-replace'
import { renumberPelagoSlides } from './pelago-pptx-edit-slide-numbers'
import { applyPptxDeleteSlide, applyPptxDuplicateSlide, applyPptxMoveSlide } from './pelago-pptx-edit-slides'
import { applyPptxTableCell } from './pelago-pptx-edit-table'
import { giveMastersOwnThemes } from './pelago-pptx-edit-theme'

export { collectEditPresentationImagePaths, parseEditPresentationChanges, type PptxEditChange }

const FALLBACK_TAGS = new Set(['Fallback'])
const P_TAGS = new Set(['p'])
const INLINE_TAGS = new Set(['t', 'br'])

export type PptxEditResult = {
  bytes: Buffer
  slideCount: number
  applied: string[]
  deckMap: string
}

function extractSimpleParagraph(inner: string | null): string {
  if (!inner) {
    return ''
  }
  let out = ''
  scanXmlElements(inner, INLINE_TAGS, (el) => {
    if (el.localName === 't' && el.inner) {
      out += decodeXmlEntities(el.inner)
    } else if (el.localName === 'br') {
      out += ' '
    }
  })
  return out.replace(/\s+/g, ' ').trim()
}

function buildUpdatedDeckMap(pkg: PptxPackage, label: string): string {
  const slides = pkg.listSlides()
  const summaries: PptxSlideSummary[] = slides.map((ref) => {
    const slideXml = stripXmlElements(pkg.readXml(ref.partPath) ?? '', FALLBACK_TAGS)
    let firstTitle = ''
    scanXmlElements(slideXml, P_TAGS, (p) => {
      const txt = extractSimpleParagraph(p.inner)
      if (txt) {
        firstTitle = txt.slice(0, 90)
        return false
      }
      return true
    })
    const inventory = scanPptxSlideInventory(slideXml, pkg.readXml(relsPathForPart(ref.partPath)), {
      slidePath: ref.partPath,
      readPartXml: (p) => pkg.readXml(p)
    })
    const notesPath = pkg.resolveSlideNotesPath(ref.partPath)
    const notesXml = notesPath ? pkg.readXml(notesPath) : null
    const notesLines = notesXml ? extractPptxNotesLines(notesXml, extractSimpleParagraph, 200) : []
    return {
      slide: ref.slideNumber,
      title: firstTitle,
      pictures: inventory.pictures,
      tables: inventory.tables,
      charts: inventory.charts,
      hasNotes: notesLines.length > 0
    }
  })
  return formatPptxDocumentMap({ label, totalSlides: slides.length, slides: summaries })
}

/** Applies all changes sequentially in memory and returns the updated `.pptx` buffer only if every change succeeds. */
export function editPptxBytes(
  rawBytes: Uint8Array,
  changes: readonly PptxEditChange[],
  options: {
    label?: string
    now?: Date
    images?: ReadonlyMap<string, DocxImageAsset>
  } = {}
): PptxEditResult {
  const label = options.label ?? 'presentation.pptx'
  const pkg = PptxPackage.open(rawBytes, label)
  const loadedImages = options.images ?? new Map<string, DocxImageAsset>()
  const applied: string[] = []

  for (let i = 0; i < changes.length; i += 1) {
    const n = i + 1
    const ch = changes[i]!
    switch (ch.kind) {
      case 'replace':
        applied.push(`${n}. ${applyPptxReplace(pkg, n, ch)}`)
        break
      case 'delete_slide':
        applied.push(`${n}. ${applyPptxDeleteSlide(pkg, n, ch.delete_slide)}`)
        break
      case 'move_slide':
        applied.push(`${n}. ${applyPptxMoveSlide(pkg, n, ch.move_slide, ch.to)}`)
        break
      case 'duplicate_slide':
        applied.push(`${n}. ${applyPptxDuplicateSlide(pkg, n, ch.duplicate_slide)}`)
        break
      case 'picture':
        applied.push(`${n}. ${applyPptxPictureChange(pkg, n, ch, loadedImages)}`)
        break
      case 'add_picture':
        applied.push(`${n}. ${applyPptxAddPicture(pkg, n, ch, loadedImages)}`)
        break
      case 'add_slide':
        applied.push(`${n}. ${applyPptxAddSlide(pkg, n, ch.add_slide)}`)
        break
      case 'chart':
        applied.push(`${n}. ${applyPptxChartEdit(pkg, n, ch)}`)
        break
      case 'set_title':
        applied.push(`${n}. ${applyPptxSetTitle(pkg, n, ch.slide, ch.set_title)}`)
        break
      case 'bullets':
        applied.push(`${n}. ${applyPptxSetBullets(pkg, n, ch.slide, ch.bullets)}`)
        break
      case 'notes':
        applied.push(`${n}. ${applyPptxSetNotes(pkg, n, ch.slide, ch.notes)}`)
        break
      case 'table':
        applied.push(`${n}. ${applyPptxTableCell(pkg, n, ch)}`)
        break
    }
  }

  renumberPelagoSlides(pkg)
  // Last, so that a notes master made on the way has its own as well.
  giveMastersOwnThemes(pkg)
  const bytes = pkg.toBuffer(options.now)
  const slideCount = pkg.listSlides().length
  return {
    bytes,
    slideCount,
    applied,
    deckMap: buildUpdatedDeckMap(pkg, label)
  }
}

/** Formats the concise post-edit report for `edit_presentation`. */
export function formatPptxEditReport(args: {
  displayPath: string
  savedAsNew: boolean
  result: PptxEditResult
  shrunkCount: number
}): string {
  const { displayPath, savedAsNew, result, shrunkCount } = args
  const header = `${savedAsNew ? 'Saved edited' : 'Edited'} PowerPoint presentation ${displayPath} (${result.bytes.byteLength} bytes; ${result.slideCount} slide${result.slideCount === 1 ? '' : 's'}; ${result.applied.length} change${result.applied.length === 1 ? '' : 's'}).`
  const shrunkLine =
    shrunkCount > 0
      ? `Shrunk ${shrunkCount} large image${shrunkCount === 1 ? '' : 's'} to fit the presentation (original files unchanged).`
      : ''
  return [header, ...result.applied, shrunkLine, result.deckMap].filter(Boolean).join('\n')
}
