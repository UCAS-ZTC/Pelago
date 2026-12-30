// PPTX speaker-notes relationship resolver and text extractor for Pelago 0-Token Source Grounding.
import { posix } from 'node:path'
import { extractXmlAttr, scanXmlElements, stripXmlElements } from './pelago-ooxml-xml-scan'
import type { OoxmlZipReader } from './pelago-ooxml-zip'

const REL_TAGS = new Set(['Relationship'])
const SLIDE_BLOCK_TAGS = new Set(['p'])
const FALLBACK_TAGS = new Set(['Fallback'])

function normalizeSlideRelTarget(slidePath: string, rawTarget: string): string | null {
  const slashed = rawTarget.replace(/\\/g, '/').trim()
  if (!slashed) {
    return null
  }
  const baseDir = posix.dirname(slidePath)
  const joined = slashed.startsWith('/') ? slashed.slice(1) : posix.join(baseDir, slashed)
  const normalized = posix.normalize(joined).replace(/^\/+/, '')
  if (!normalized || normalized === '.' || normalized.startsWith('..')) {
    return null
  }
  return normalized
}

export function resolveSlideNotesPath(zip: OoxmlZipReader, slidePath: string): string | null {
  const dir = posix.dirname(slidePath)
  const file = posix.basename(slidePath)
  const relsXml = zip.readXmlEntry(`${dir}/_rels/${file}.rels`)
  let targetPath: string | null = null
  if (relsXml) {
    scanXmlElements(relsXml, REL_TAGS, (el) => {
      const type = extractXmlAttr(el.attrs, 'Type') ?? ''
      const target = extractXmlAttr(el.attrs, 'Target') ?? ''
      if (
        type.toLowerCase().includes('notesslide') ||
        /notesslides\/notesslide\d+\.xml$/i.test(target)
      ) {
        const norm = normalizeSlideRelTarget(slidePath, target)
        if (norm && zip.hasEntry(norm)) {
          targetPath = norm
          return false
        }
      }
      return true
    })
  }
  // Why: the numbers in the names say nothing; a slide with relations but no notes has none.
  if (targetPath || relsXml) {
    return targetPath
  }
  const numMatch = /slide(\d+)\.xml$/i.exec(file)
  if (numMatch) {
    const fallback = `ppt/notesSlides/notesSlide${numMatch[1]}.xml`
    if (zip.hasEntry(fallback)) {
      return fallback
    }
  }
  return null
}

export function extractPptxNotesLines(
  notesXml: string,
  extractParagraph: (innerXml: string | null) => string,
  maxBlocks: number
): string[] {
  const cleanNotes = stripXmlElements(notesXml, FALLBACK_TAGS)
  const notesLines: string[] = []
  scanXmlElements(
    cleanNotes,
    SLIDE_BLOCK_TAGS,
    (block) => {
      if (block.localName === 'p' && block.inner) {
        const txt = extractParagraph(block.inner)
        if (txt && !/^\d+$/.test(txt)) {
          notesLines.push(txt)
        }
      }
      return true
    },
    maxBlocks
  )
  return notesLines
}
