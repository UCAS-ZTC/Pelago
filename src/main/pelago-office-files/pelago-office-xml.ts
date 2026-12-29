// XML text rules and the parts every Office file has, shared by the Word and the Excel writer.
import {
  buildOoxmlZipBuffer,
  type OoxmlZipInputEntry
} from '../pelago-presentations/pelago-ooxml-zip-writer'
import { escapeXml } from '../pelago-presentations/pelago-pptx-xml-helpers'

export const OFFICE_XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
export const OFFICE_REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PACKAGE_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'

/** Something the model can put right itself; the message is its instruction. */
export class OfficeInputError extends Error {}

/** Escapes text for XML 1.0 and drops the characters XML 1.0 does not allow. */
export function escapeOfficeXml(raw: string): string {
  return escapeXml(raw.replace(/[\uFFFE\uFFFF]/g, ''))
}

export function officeContentTypes(
  overrides: readonly (readonly [string, string])[],
  defaults: readonly (readonly [string, string])[] = []
): string {
  return [
    `${OFFICE_XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`,
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    defaults
      .map(([ext, type]) => `<Default Extension="${ext}" ContentType="${type}"/>`)
      .join(''),
    overrides
      .map(([part, type]) => `<Override PartName="${part}" ContentType="${type}"/>`)
      .join(''),
    '</Types>'
  ].join('')
}

export type OfficeRelationship = { id: string; type: string; target: string; external?: boolean }

export function officeRelationships(relationships: readonly OfficeRelationship[]): string {
  return [
    `${OFFICE_XML_HEADER}<Relationships xmlns="${PACKAGE_REL_NS}">`,
    relationships
      .map(
        (rel) =>
          `<Relationship Id="${rel.id}" Type="${rel.type}" Target="${escapeOfficeXml(rel.target)}"${rel.external ? ' TargetMode="External"' : ''}/>`
      )
      .join(''),
    '</Relationships>'
  ].join('')
}

/** Zips the parts together with the package relationships and the document properties. */
export function buildOfficePackage(args: {
  mainPart: string
  contentTypes: readonly (readonly [string, string])[]
  defaultContentTypes?: readonly (readonly [string, string])[]
  parts: readonly OoxmlZipInputEntry[]
  title?: string
  now?: Date
}): Buffer {
  const now = args.now ?? new Date()
  const stamp = `${now.toISOString().slice(0, 19)}Z`
  const core =
    `${OFFICE_XML_HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `${args.title ? `<dc:title>${escapeOfficeXml(args.title)}</dc:title>` : ''}<dc:creator>Pelago</dc:creator>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${stamp}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${stamp}</dcterms:modified></cp:coreProperties>`
  return buildOoxmlZipBuffer(
    [
      {
        path: '[Content_Types].xml',
        data: officeContentTypes(
          [
            ...args.contentTypes,
            ['/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml']
          ],
          args.defaultContentTypes
        )
      },
      {
        path: '_rels/.rels',
        data: officeRelationships([
          { id: 'rId1', type: `${OFFICE_REL_NS}/officeDocument`, target: args.mainPart },
          {
            id: 'rId2',
            type: `${PACKAGE_REL_NS}/metadata/core-properties`,
            target: 'docProps/core.xml'
          }
        ])
      },
      { path: 'docProps/core.xml', data: core },
      ...args.parts
    ],
    now
  )
}

const WIDE_CHARACTER_RE =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/

/** True for text with Chinese, Japanese or Korean characters or their punctuation. */
export function hasWideCharacters(text: string): boolean {
  return WIDE_CHARACTER_RE.test(text)
}

/** Width in Latin characters; a Chinese character and an emoji count double. */
export function textDisplayWidth(text: string): number {
  let width = 0
  for (const char of text) {
    width += char.length > 1 || WIDE_CHARACTER_RE.test(char) ? 2 : 1
  }
  return width
}
