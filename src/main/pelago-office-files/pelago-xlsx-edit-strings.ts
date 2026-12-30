// Surgical append-only xl/sharedStrings.xml editor preserving rich-text <si> and <rPh> verbatim.
import {
  decodeXmlEntities,
  extractXmlAttr,
  scanXmlElements,
  stripXmlElements
} from '../pelago-grounding/pelago-ooxml-xml-scan'
import { escapeOfficeXml, OFFICE_XML_HEADER } from './pelago-office-xml'
import { SHEET_NS } from './pelago-xlsx-styles'
import { findDirectChildSpans, findRootElementSpan, setXmlAttr } from './pelago-xlsx-xml-splice'

const CHARACTER_CODE_RE = /_x[0-9A-Fa-f]{4}_/g
const EDGE_SPACE_RE = /^\s|\s$/
const SI_TAGS = new Set(['si'])
const T_TAGS = new Set(['t'])
const RPH_TAGS = new Set(['rPh'])
const RICH_TAGS = new Set(['r', 'rPr', 'rPh'])

function decodeSiText(inner: string | null): string {
  if (!inner) { return '' }
  const clean = stripXmlElements(inner, RPH_TAGS)
  let val = ''
  scanXmlElements(clean, T_TAGS, (t) => {
    if (t.inner) { val += decodeXmlEntities(t.inner) }
  })
  return val
}

function isPlainSi(inner: string | null): boolean {
  if (inner === null) { return true }
  const children = findDirectChildSpans(inner)
  return children.length <= 1 && children.every((c) => c.localName === 't' && !RICH_TAGS.has(c.localName))
}

/** Preserves every existing `<si>` entry byte-for-byte while appending new plain strings at the end. */
export class EditableSharedStrings {
  private readonly rawEntries: string[] = []
  private readonly decodedTexts: string[] = []
  private readonly plainIndex = new Map<string, number>()
  private readonly originalXml: string | null
  private totalCount = 0
  private dirty = false

  constructor(xml: string | null) {
    this.originalXml = xml
    if (!xml) { return }
    const root = findRootElementSpan(xml)
    if (!root) { return }
    const parsedCount = Number.parseInt(extractXmlAttr(root.attrs, 'count') ?? '', 10)
    if (Number.isInteger(parsedCount) && parsedCount >= 0) {
      this.totalCount = parsedCount
    }
    if (!root.inner) { return }
    for (const si of findDirectChildSpans(root.inner, SI_TAGS)) {
      const idx = this.rawEntries.length
      this.rawEntries.push(root.inner.slice(si.start, si.end))
      const text = decodeSiText(si.inner)
      this.decodedTexts.push(text)
      if (isPlainSi(si.inner) && !this.plainIndex.has(text)) {
        this.plainIndex.set(text, idx)
      }
    }
    if (this.totalCount < this.rawEntries.length) {
      this.totalCount = this.rawEntries.length
    }
  }

  get isDirty(): boolean {
    return this.dirty
  }

  get existedOriginally(): boolean {
    return this.originalXml !== null
  }

  get length(): number {
    return this.decodedTexts.length
  }

  get(index: number): string {
    return this.decodedTexts[index] ?? ''
  }

  /** Reuses an existing plain `<si>` if present, otherwise appends a new plain `<si>` entry. */
  add(text: string): number {
    const normalized = text.replace(/\r\n?/g, '\n')
    const existing = this.plainIndex.get(normalized)
    if (existing !== undefined) {
      return existing
    }
    const idx = this.rawEntries.length
    const encoded = escapeOfficeXml(normalized.replace(CHARACTER_CODE_RE, '_x005F$&'))
    const spaceAttr = EDGE_SPACE_RE.test(normalized) ? ' xml:space="preserve"' : ''
    this.rawEntries.push(`<si><t${spaceAttr}>${encoded}</t></si>`)
    this.decodedTexts.push(normalized)
    this.plainIndex.set(normalized, idx)
    this.totalCount += 1
    this.dirty = true
    return idx
  }

  toXml(): string {
    if (!this.dirty && this.originalXml !== null) {
      return this.originalXml
    }
    const uniqueCount = this.rawEntries.length
    const count = Math.max(this.totalCount, uniqueCount)
    if (this.originalXml) {
      const root = findRootElementSpan(this.originalXml)
      if (root) {
        let attrs = setXmlAttr(root.attrs, 'count', String(count))
        attrs = setXmlAttr(attrs, 'uniqueCount', String(uniqueCount))
        const prefix = this.originalXml.slice(0, root.start)
        const suffix = this.originalXml.slice(root.end)
        return `${prefix}<${root.tagName}${attrs}>${this.rawEntries.join('')}</${root.tagName}>${suffix}`
      }
    }
    return `${OFFICE_XML_HEADER}<sst xmlns="${SHEET_NS}" count="${count}" uniqueCount="${uniqueCount}">${this.rawEntries.join('')}</sst>`
  }
}
