// Pure-TS zero-dependency DOCX text/table extractor & shared XML helpers for Pelago 0-Token Source Grounding.
import { extname } from 'node:path'
import { PELAGO_ARTIFACT_MAX_SOURCE_BYTES } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { sha256Buffer } from './pelago-document-source-constants'
import { decodeXmlEntities, scanXmlElements, stripXmlElements } from './pelago-ooxml-xml-scan'
import { openOoxmlZipArchive } from './pelago-ooxml-zip'

import { isPptxFilePath } from './pelago-pptx-source-parser'

export { decodeXmlEntities, extractXmlAttr } from './pelago-ooxml-xml-scan'
export {
  extractPptxGroundingSource,
  isPptxFilePath,
  PPTX_MEDIA_TYPE
} from './pelago-pptx-source-parser'
export { extractXlsxGroundingSource, XLSX_MEDIA_TYPE } from './pelago-xlsx-source-parser'

export const DOCX_MEDIA_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

const MAX_DOCX_BLOCKS = 20_000
const MAX_DOCX_HEADER_FOOTER_PARTS = 16
const DOCX_BLOCK_TAGS = new Set(['tbl', 'p'])
const DOCX_TR_TAGS = new Set(['tr'])
const DOCX_TC_TAGS = new Set(['tc'])
const DOCX_P_TAGS = new Set(['p'])
const DOCX_INLINE_TAGS = new Set(['t', 'tab', 'br', 'cr'])
const FALLBACK_TAGS = new Set(['Fallback'])

export function isDocxFilePath(filePath: string): boolean {
  return extname(filePath).toLowerCase() === '.docx'
}

export function isXlsxFilePath(filePath: string): boolean {
  return extname(filePath).toLowerCase() === '.xlsx'
}

export function isOoxmlFilePath(filePath: string): boolean {
  return isDocxFilePath(filePath) || isXlsxFilePath(filePath) || isPptxFilePath(filePath)
}

export function cleanInlineCell(text: string): string {
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\p{Cc}/gu, '')
    .trim()
}

function clampUtf8Text(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) {
    return text
  }
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (Buffer.byteLength(text.slice(0, mid), 'utf8') <= maxBytes) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }
  if (lo > 0 && text.charCodeAt(lo - 1) >= 0xd800 && text.charCodeAt(lo - 1) <= 0xdbff) {
    lo -= 1
  }
  return text.slice(0, lo)
}

function extractDocxParagraphText(innerXml: string | null): string {
  if (!innerXml) {
    return ''
  }
  let out = ''
  scanXmlElements(innerXml, DOCX_INLINE_TAGS, (el) => {
    if (el.localName === 't') {
      if (el.inner) {
        out += decodeXmlEntities(el.inner)
      }
    } else if (el.localName === 'tab') {
      out += '\t'
    } else {
      out += '\n'
    }
  })
  return out
    .replace(/\r\n?/g, '\n')
    .replace(/[^\S\n\t]+/g, ' ')
    .trim()
}

function partNumericSortKey(entryPath: string): number {
  const m = /(\d+)\.xml$/i.exec(entryPath)
  return m ? Number.parseInt(m[1]!, 10) : Number.MAX_SAFE_INTEGER
}

function extractDocxPartBlocks(
  rawXml: string,
  pushLine: (line: string) => boolean,
  hasBudget: () => boolean
): void {
  const cleanDocXml = stripXmlElements(rawXml, FALLBACK_TAGS)
  scanXmlElements(
    cleanDocXml,
    DOCX_BLOCK_TAGS,
    (block) => {
      if (!hasBudget()) {
        return false
      }
      if (block.localName === 'tbl' && block.inner) {
        scanXmlElements(block.inner, DOCX_TR_TAGS, (row) => {
          if (!row.inner || !hasBudget()) {
            return hasBudget()
          }
          const cellTexts: string[] = []
          scanXmlElements(row.inner, DOCX_TC_TAGS, (cell) => {
            if (!cell.inner) {
              cellTexts.push('')
              return
            }
            const paras: string[] = []
            scanXmlElements(cell.inner, DOCX_P_TAGS, (p) => {
              const txt = extractDocxParagraphText(p.inner)
              if (txt) {
                paras.push(txt)
              }
            })
            cellTexts.push(cleanInlineCell(paras.join(' ')))
          })
          if (cellTexts.some(Boolean) && !pushLine(cellTexts.join('\t'))) {
            return false
          }
          return true
        })
      } else if (block.localName === 'p' && block.inner) {
        const text = extractDocxParagraphText(block.inner)
        if (text && !pushLine(text)) {
          return false
        }
      }
      return hasBudget()
    },
    MAX_DOCX_BLOCKS
  )
}

/** Extracts normalized paragraphs, tables, headers, and footers from a local `.docx` buffer (0-token grounding ready). */
export function extractDocxGroundingSource(
  data: Uint8Array,
  label = 'document.docx',
  maxTextBytes = PELAGO_ARTIFACT_MAX_SOURCE_BYTES
): { text: string; mediaType: string; rawFileSha256: string; truncated?: boolean } {
  const zip = openOoxmlZipArchive(data, label)
  const docXml = zip.readXmlEntry('word/document.xml')
  if (!docXml) {
    throw new Error(`"${label}" is not a valid Word .docx document (missing word/document.xml).`)
  }
  const lines: string[] = []
  let byteBudget = maxTextBytes
  let truncated = false
  const pushLine = (line: string): boolean => {
    const clean = line.replace(/\p{Cc}/gu, (ch) => (ch === '\t' || ch === '\n' ? ch : '')).trim()
    if (!clean) {
      return true
    }
    const cost = Buffer.byteLength(clean, 'utf8') + 1
    if (cost > byteBudget) {
      const clipped = clampUtf8Text(clean, Math.max(0, byteBudget - 1)).trim()
      if (clipped) {
        lines.push(clipped)
      }
      byteBudget = 0
      truncated = true
      return false
    }
    lines.push(clean)
    byteBudget -= cost
    return true
  }
  const hasBudget = () => byteBudget > 0

  const entries = zip.listEntries()
  const headerPaths = entries
    .filter((e) => /^word\/header\d+\.xml$/i.test(e))
    .toSorted((a, b) => partNumericSortKey(a) - partNumericSortKey(b))
    .slice(0, MAX_DOCX_HEADER_FOOTER_PARTS)
  const footerPaths = entries
    .filter((e) => /^word\/footer\d+\.xml$/i.test(e))
    .toSorted((a, b) => partNumericSortKey(a) - partNumericSortKey(b))
    .slice(0, MAX_DOCX_HEADER_FOOTER_PARTS)

  for (const hp of headerPaths) {
    if (!hasBudget()) {
      break
    }
    const xml = zip.readXmlEntry(hp)
    if (xml) {
      extractDocxPartBlocks(xml, pushLine, hasBudget)
    }
  }
  if (hasBudget()) {
    extractDocxPartBlocks(docXml, pushLine, hasBudget)
  }
  for (const fp of footerPaths) {
    if (!hasBudget()) {
      break
    }
    const xml = zip.readXmlEntry(fp)
    if (xml) {
      extractDocxPartBlocks(xml, pushLine, hasBudget)
    }
  }

  return {
    text: lines.join('\n'),
    mediaType: DOCX_MEDIA_TYPE,
    rawFileSha256: sha256Buffer(data),
    ...(truncated ? { truncated: true } : {})
  }
}
