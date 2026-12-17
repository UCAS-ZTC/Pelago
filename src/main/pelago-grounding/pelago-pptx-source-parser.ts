// Pure-TS zero-dependency PPTX presentation slide extractor for Pelago 0-Token Source Grounding.
import { extname, posix } from 'node:path'
import { PELAGO_ARTIFACT_MAX_SOURCE_BYTES } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { sha256Buffer } from './pelago-document-source-constants'
import {
  decodeXmlEntities,
  extractXmlAttr,
  scanXmlElements,
  stripXmlElements
} from './pelago-ooxml-xml-scan'
import { openOoxmlZipArchive } from './pelago-ooxml-zip'
import type { DocumentPageLineRange } from './pelago-pdf-page-ranges'
import { extractPptxNotesLines, resolveSlideNotesPath } from './pelago-pptx-notes-helper'

export const PPTX_MEDIA_TYPE =
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'

const MAX_PPTX_SLIDES = 200
const MAX_PPTX_BLOCKS_PER_SLIDE = 2_000

const REL_TAGS = new Set(['Relationship'])
const SLD_ID_TAGS = new Set(['sldId'])
const SLIDE_BLOCK_TAGS = new Set(['tbl', 'p'])
const TR_TAGS = new Set(['tr'])
const TC_TAGS = new Set(['tc'])
const P_TAGS = new Set(['p'])
const INLINE_TAGS = new Set(['t', 'tab', 'br'])
const FALLBACK_TAGS = new Set(['Fallback'])

export function isPptxFilePath(filePath: string): boolean {
  return extname(filePath).toLowerCase() === '.pptx'
}

function cleanInlineSlideCell(text: string): string {
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .trim()
}

function normalizePptRelTarget(rawTarget: string): string | null {
  const slashed = rawTarget.replace(/\\/g, '/').trim()
  if (!slashed) {
    return null
  }
  const joined = slashed.startsWith('/') ? slashed.slice(1) : posix.join('ppt', slashed)
  const normalized = posix.normalize(joined).replace(/^\/+/, '')
  if (!normalized || normalized === '.' || normalized.startsWith('..')) {
    return null
  }
  return normalized
}

function slideNumericSortKey(entryPath: string): number {
  const m = /slide(\d+)\.xml$/i.exec(entryPath)
  return m ? Number.parseInt(m[1]!, 10) : Number.MAX_SAFE_INTEGER
}

function resolvePresentationSlides(zip: ReturnType<typeof openOoxmlZipArchive>): string[] {
  const presXml = zip.readXmlEntry('ppt/presentation.xml')
  const relsXml = zip.readXmlEntry('ppt/_rels/presentation.xml.rels')
  const relTargets = new Map<string, string>()
  if (relsXml) {
    scanXmlElements(relsXml, REL_TAGS, (el) => {
      const id = extractXmlAttr(el.attrs, 'Id')
      const target = extractXmlAttr(el.attrs, 'Target')
      if (id && target) {
        const norm = normalizePptRelTarget(target)
        if (norm) {
          relTargets.set(id, norm)
        }
      }
    })
  }
  const slides: string[] = []
  const seen = new Set<string>()
  if (presXml) {
    scanXmlElements(
      presXml,
      SLD_ID_TAGS,
      (el) => {
        if (slides.length >= MAX_PPTX_SLIDES) {
          return false
        }
        const rId = extractXmlAttr(el.attrs, 'r:id') ?? extractXmlAttr(el.attrs, 'id')
        const target = rId ? relTargets.get(rId) : undefined
        if (target && !seen.has(target) && zip.hasEntry(target)) {
          seen.add(target)
          slides.push(target)
        }
        return true
      },
      MAX_PPTX_SLIDES
    )
  }
  if (slides.length === 0) {
    const fallback = zip
      .listEntries()
      .filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e))
      .sort((a, b) => slideNumericSortKey(a) - slideNumericSortKey(b))
      .slice(0, MAX_PPTX_SLIDES)
    slides.push(...fallback)
  }
  return slides
}

function extractSlideParagraphText(innerXml: string | null): string {
  if (!innerXml) {
    return ''
  }
  let out = ''
  scanXmlElements(innerXml, INLINE_TAGS, (el) => {
    if (el.localName === 't') {
      if (el.inner) {
        out += decodeXmlEntities(el.inner)
      }
    } else if (el.localName === 'tab') {
      out += '\t'
    } else {
      out += ' '
    }
  })
  return out
    .replace(/[\r\n]+/g, ' ')
    .replace(/\p{Cc}/gu, (ch) => (ch === '\t' ? ch : ''))
    .replace(/[^\S\t]+/g, ' ')
    .trim()
}

function sanitizeSlideLine(line: string): string {
  // Prevent slide body text from spoofing `--- Slide N ---` delimiters.
  return /^--- Slide \d+ ---$/.test(line) ? line.replace(/^---/, '- --') : line
}

/** Extracts slide-delimited text, speaker notes, and 1-based slide line ranges from a local `.pptx` buffer. */
export function extractPptxGroundingSource(
  data: Uint8Array,
  label = 'presentation.pptx',
  maxTextBytes = PELAGO_ARTIFACT_MAX_SOURCE_BYTES
): {
  text: string
  mediaType: string
  pageCount: number
  rawFileSha256: string
  pageLineRanges: DocumentPageLineRange[]
  truncated?: boolean
} {
  const zip = openOoxmlZipArchive(data, label)
  const slidePaths = resolvePresentationSlides(zip)
  if (slidePaths.length === 0) {
    throw new Error(`"${label}" is not a valid PowerPoint .pptx presentation (no slides found).`)
  }

  const outLines: string[] = []
  const pageLineRanges: DocumentPageLineRange[] = []
  let byteBudget = maxTextBytes
  let truncated = false
  const pushLine = (line: string): boolean => {
    const cost = Buffer.byteLength(line, 'utf8') + 1
    if (cost > byteBudget) {
      byteBudget = 0
      truncated = true
      return false
    }
    outLines.push(line)
    byteBudget -= cost
    return true
  }

  for (let sIdx = 0; sIdx < slidePaths.length; sIdx += 1) {
    if (byteBudget <= 0) {
      break
    }
    const xml = zip.readXmlEntry(slidePaths[sIdx]!)
    if (!xml) {
      continue
    }
    const slideNum = sIdx + 1
    const lineStart = outLines.length + 1
    if (!pushLine(`--- Slide ${slideNum} ---`)) {
      break
    }

    const cleanSlideXml = stripXmlElements(xml, FALLBACK_TAGS)
    scanXmlElements(
      cleanSlideXml,
      SLIDE_BLOCK_TAGS,
      (block) => {
        if (byteBudget <= 0) {
          return false
        }
        if (block.localName === 'tbl' && block.inner) {
          scanXmlElements(block.inner, TR_TAGS, (row) => {
            if (!row.inner || byteBudget <= 0) {
              return byteBudget > 0
            }
            const cells: string[] = []
            scanXmlElements(row.inner, TC_TAGS, (cell) => {
              if (!cell.inner) {
                cells.push('')
                return
              }
              const paras: string[] = []
              scanXmlElements(cell.inner, P_TAGS, (p) => {
                const txt = extractSlideParagraphText(p.inner)
                if (txt) {
                  paras.push(txt)
                }
              })
              cells.push(cleanInlineSlideCell(paras.join(' ')))
            })
            if (cells.some(Boolean) && !pushLine(sanitizeSlideLine(cells.join('\t')))) {
              return false
            }
            return true
          })
        } else if (block.localName === 'p' && block.inner) {
          const txt = extractSlideParagraphText(block.inner)
          if (txt && !pushLine(sanitizeSlideLine(txt))) {
            return false
          }
        }
        return byteBudget > 0
      },
      MAX_PPTX_BLOCKS_PER_SLIDE
    )

    if (byteBudget > 0) {
      const notesPath = resolveSlideNotesPath(zip, slidePaths[sIdx]!)
      const notesXml = notesPath ? zip.readXmlEntry(notesPath) : null
      if (notesXml) {
        const notesLines = extractPptxNotesLines(
          notesXml,
          extractSlideParagraphText,
          MAX_PPTX_BLOCKS_PER_SLIDE
        )
        if (notesLines.length > 0 && pushLine('[Speaker Notes]')) {
          for (const nl of notesLines) {
            if (!pushLine(sanitizeSlideLine(nl))) {
              break
            }
          }
        }
      }
    }

    pageLineRanges.push({
      page: slideNum,
      lineStart,
      lineEnd: outLines.length
    })
  }

  return {
    text: outLines.join('\n'),
    mediaType: PPTX_MEDIA_TYPE,
    pageCount: slidePaths.length,
    rawFileSha256: sha256Buffer(data),
    pageLineRanges,
    ...(truncated ? { truncated: true } : {})
  }
}
