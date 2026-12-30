// OOXML relationship (.rels) and [Content_Types].xml surgical helpers for XLSX editing.
import { posix } from 'node:path'
import { decodeXmlEntities, extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { escapeOfficeXml } from './pelago-office-xml'
import {
  applyXmlSplices,
  findDirectChildSpans,
  findRootElementSpan,
  type XmlSplice
} from './pelago-xlsx-xml-splice'

export type ParsedRel = {
  id: string
  type: string
  target: string
  resolvedPath: string | null
  targetMode?: string
}

export function resolveOoxmlRelTarget(ownerPartPath: string, rawTarget: string): string | null {
  const slashed = rawTarget.replace(/\\/g, '/').trim()
  if (!slashed) { return null }
  const joined = slashed.startsWith('/')
    ? slashed.slice(1)
    : posix.join(posix.dirname(ownerPartPath), slashed)
  const norm = posix.normalize(joined).replace(/^\/+/, '')
  return !norm || norm === '.' || norm.startsWith('..') ? null : norm
}

export function relsPathForPart(partPath: string): string {
  const clean = partPath.replace(/^\/+/, '')
  const dir = posix.dirname(clean)
  const base = posix.basename(clean)
  return dir === '.' ? `_rels/${base}.rels` : `${dir}/_rels/${base}.rels`
}

export function parsePartRelationships(relsXml: string | null, ownerPartPath: string): ParsedRel[] {
  if (!relsXml) { return [] }
  const root = findRootElementSpan(relsXml)
  if (!root?.inner) { return [] }
  const out: ParsedRel[] = []
  for (const el of findDirectChildSpans(root.inner, new Set(['Relationship']))) {
    const id = extractXmlAttr(el.attrs, 'Id') ?? ''
    const type = extractXmlAttr(el.attrs, 'Type') ?? ''
    const target = extractXmlAttr(el.attrs, 'Target') ?? ''
    const targetMode = extractXmlAttr(el.attrs, 'TargetMode') ?? undefined
    if (id && target) {
      out.push({
        id,
        type,
        target,
        resolvedPath: targetMode === 'External' ? null : resolveOoxmlRelTarget(ownerPartPath, target),
        ...(targetMode ? { targetMode } : {})
      })
    }
  }
  return out
}

export function removeRelationshipEntries(
  relsXml: string,
  predicate: (rel: { id: string; type: string; target: string }) => boolean
): { xml: string; changed: boolean } {
  const root = findRootElementSpan(relsXml)
  if (!root?.inner) { return { xml: relsXml, changed: false } }
  const splices: XmlSplice[] = []
  for (const el of findDirectChildSpans(root.inner, new Set(['Relationship']))) {
    const id = extractXmlAttr(el.attrs, 'Id') ?? ''
    const type = extractXmlAttr(el.attrs, 'Type') ?? ''
    const target = extractXmlAttr(el.attrs, 'Target') ?? ''
    if (predicate({ id, type, target })) {
      splices.push({ start: root.openEnd + el.start, end: root.openEnd + el.end, replacement: '' })
    }
  }
  if (splices.length === 0) { return { xml: relsXml, changed: false } }
  return { xml: applyXmlSplices(relsXml, splices), changed: true }
}

export function appendRelationshipEntry(
  relsXml: string,
  rel: { id: string; type: string; target: string }
): string {
  const entry = `<Relationship Id="${escapeOfficeXml(rel.id)}" Type="${escapeOfficeXml(rel.type)}" Target="${escapeOfficeXml(rel.target)}"/>`
  const root = findRootElementSpan(relsXml)
  if (!root) { return relsXml }
  if (root.inner === null) {
    return `${relsXml.slice(0, root.end - 2)}>${entry}</${root.tagName}>${relsXml.slice(root.end)}`
  }
  return `${relsXml.slice(0, root.closeStart)}${entry}${relsXml.slice(root.closeStart)}`
}

export function removeContentTypeOverride(ctXml: string, partName: string): { xml: string; changed: boolean } {
  const targetLower = (partName.startsWith('/') ? partName : `/${partName}`).toLowerCase()
  const root = findRootElementSpan(ctXml)
  if (!root?.inner) { return { xml: ctXml, changed: false } }
  const splices: XmlSplice[] = []
  for (const el of findDirectChildSpans(root.inner, new Set(['Override']))) {
    const pn = (extractXmlAttr(el.attrs, 'PartName') ?? '').toLowerCase()
    if (pn === targetLower) {
      splices.push({ start: root.openEnd + el.start, end: root.openEnd + el.end, replacement: '' })
    }
  }
  if (splices.length === 0) { return { xml: ctXml, changed: false } }
  return { xml: applyXmlSplices(ctXml, splices), changed: true }
}

export function ensureContentTypeOverride(ctXml: string, partName: string, contentType: string): string {
  const normPart = partName.startsWith('/') ? partName : `/${partName}`
  const targetLower = normPart.toLowerCase()
  const root = findRootElementSpan(ctXml)
  if (!root?.inner) { return ctXml }
  for (const el of findDirectChildSpans(root.inner, new Set(['Override']))) {
    if ((extractXmlAttr(el.attrs, 'PartName') ?? '').toLowerCase() === targetLower) {
      return ctXml
    }
  }
  const entry = `<Override PartName="${escapeOfficeXml(normPart)}" ContentType="${escapeOfficeXml(contentType)}"/>`
  return `${ctXml.slice(0, root.closeStart)}${entry}${ctXml.slice(root.closeStart)}`
}

export function decodeElementInnerText(inner: string | null): string {
  return inner ? decodeXmlEntities(inner) : ''
}
