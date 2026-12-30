// Relationship (.rels) and [Content_Types].xml helpers for OOXML package editing.
import { posix } from 'node:path'
import { extractXmlAttr, scanXmlElements } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { escapeOfficeXml, officeRelationships } from './pelago-office-xml'

const REL_TAGS = new Set(['Relationship'])
const CT_TAGS = new Set(['Default', 'Override'])

export type DocxRelEntry = {
  id: string
  type: string
  target: string
  targetMode?: string
}

export function normalizePartPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '')
}

/** Resolves a relationship Target relative to its owning OOXML part path (e.g. `word/document.xml`). */
export function resolvePartTargetPath(ownerPartPath: string, target: string): string {
  const cleaned = target.replace(/\\/g, '/')
  if (cleaned.startsWith('/')) {
    return cleaned.replace(/^\/+/, '')
  }
  const ownerDir = posix.dirname(normalizePartPath(ownerPartPath))
  return posix.normalize(ownerDir === '.' ? cleaned : posix.join(ownerDir, cleaned))
}

/** Computes the `.rels` path for a given OOXML part path (`word/document.xml` -> `word/_rels/document.xml.rels`). */
export function relsPathForPart(partPath: string): string {
  const clean = normalizePartPath(partPath)
  const dir = posix.dirname(clean)
  const base = posix.basename(clean)
  return dir === '.' ? `_rels/${base}.rels` : `${dir}/_rels/${base}.rels`
}

export function parseOoxmlRels(relsXml: string | null | undefined): DocxRelEntry[] {
  if (!relsXml) {
    return []
  }
  const out: DocxRelEntry[] = []
  scanXmlElements(relsXml, REL_TAGS, (el) => {
    const id = extractXmlAttr(el.attrs, 'Id')
    const type = extractXmlAttr(el.attrs, 'Type')
    const target = extractXmlAttr(el.attrs, 'Target')
    const targetMode = extractXmlAttr(el.attrs, 'TargetMode') ?? undefined
    if (id && type && target) {
      out.push({ id, type, target, ...(targetMode ? { targetMode } : {}) })
    }
  })
  return out
}

export function appendRelToRelsXml(
  existingXml: string | null,
  rel: { id: string; type: string; target: string; external?: boolean }
): string {
  const tag =
    `<Relationship Id="${escapeOfficeXml(rel.id)}" Type="${escapeOfficeXml(rel.type)}" Target="${escapeOfficeXml(rel.target)}"` +
    `${rel.external ? ' TargetMode="External"' : ''}/>`
  if (!existingXml) {
    return officeRelationships([rel])
  }
  const closeIdx = existingXml.lastIndexOf('</Relationships>')
  if (closeIdx === -1) {
    const existing = parseOoxmlRels(existingXml)
    return officeRelationships([
      ...existing.map((r) => ({ id: r.id, type: r.type, target: r.target, external: r.targetMode === 'External' })),
      rel
    ])
  }
  return `${existingXml.slice(0, closeIdx)}${tag}${existingXml.slice(closeIdx)}`
}

export function removeRelFromRelsXml(xml: string, relId: string): string {
  const escaped = relId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return xml.replace(
    new RegExp(`<Relationship\\b[^>]*\\bId="${escaped}"[^>]*(?:\\/>|><\\/Relationship>)`),
    ''
  )
}

export function ensureDefaultContentTypeXml(
  xml: string,
  extension: string,
  contentType: string
): string {
  const lowerExt = extension.toLowerCase()
  let has = false
  scanXmlElements(xml, CT_TAGS, (el) => {
    if (el.localName === 'Default' && extractXmlAttr(el.attrs, 'Extension')?.toLowerCase() === lowerExt) {
      has = true
      return false
    }
    return true
  })
  if (has) {
    return xml
  }
  const tag = `<Default Extension="${escapeOfficeXml(lowerExt)}" ContentType="${escapeOfficeXml(contentType)}"/>`
  const firstOverride = xml.indexOf('<Override')
  const insertAt = firstOverride !== -1 ? firstOverride : xml.lastIndexOf('</Types>')
  return insertAt !== -1 ? `${xml.slice(0, insertAt)}${tag}${xml.slice(insertAt)}` : xml
}

export function ensureOverrideContentTypeXml(
  xml: string,
  partPath: string,
  contentType: string
): string {
  const normalized = `/${normalizePartPath(partPath)}`
  const lower = normalized.toLowerCase()
  let has = false
  scanXmlElements(xml, CT_TAGS, (el) => {
    if (el.localName === 'Override' && extractXmlAttr(el.attrs, 'PartName')?.toLowerCase() === lower) {
      has = true
      return false
    }
    return true
  })
  if (has) {
    return xml
  }
  const tag = `<Override PartName="${escapeOfficeXml(normalized)}" ContentType="${escapeOfficeXml(contentType)}"/>`
  const closeIdx = xml.lastIndexOf('</Types>')
  return closeIdx !== -1 ? `${xml.slice(0, closeIdx)}${tag}${xml.slice(closeIdx)}` : xml
}

export function removeOverrideContentTypeXml(xml: string, partPath: string): string {
  const escaped = `/${normalizePartPath(partPath)}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return xml.replace(new RegExp(`<Override\\b[^>]*\\bPartName="${escaped}"[^>]*\\/>`, 'i'), '')
}
