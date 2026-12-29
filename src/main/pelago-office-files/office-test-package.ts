// Test helper: opens a written Office file and checks that every XML part is well-formed.
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'

const MARKUP_RE = /<\?xml[^>]*\?>|<(\/?)([\w:]+)((?:\s+[\w:]+="[^"<]*")*)\s*(\/?)>/gy
const TEXT_RE = /[^<&]+|&(?:amp|lt|gt|quot|apos);/gy

function assertWellFormed(xml: string, name: string): void {
  const open: string[] = []
  let at = 0
  while (at < xml.length) {
    TEXT_RE.lastIndex = at
    MARKUP_RE.lastIndex = at
    const text = TEXT_RE.exec(xml)
    const markup = text ? null : MARKUP_RE.exec(xml)
    if (!text && !markup) {
      throw new Error(`${name} is not well-formed at: ${xml.slice(at, at + 80)}`)
    }
    if (markup?.[2]) {
      const attributes = [...(markup[3] ?? '').matchAll(/([\w:]+)=/g)].map((match) => match[1])
      if (new Set(attributes).size !== attributes.length) {
        throw new Error(`${name} repeats an attribute: ${markup[0]}`)
      }
      if (markup[1]) {
        if (open.pop() !== markup[2]) {
          throw new Error(`${name} closes the wrong element: ${markup[0]}`)
        }
      } else if (!markup[4]) {
        open.push(markup[2])
      }
    }
    at += (text ?? markup)![0].length
  }
  if (open.length > 0) {
    throw new Error(`${name} leaves <${open.join('>, <')}> open`)
  }
}

export function readOfficeParts(bytes: Uint8Array): (path: string) => string {
  const zip = openOoxmlZipArchive(bytes, 'written file')
  const entries = zip.listEntries()
  const parts = new Map<string, string>()
  for (const path of entries) {
    if (path.endsWith('.xml') || path.endsWith('.rels')) {
      const xml = zip.readXmlEntry(path) ?? ''
      assertWellFormed(xml, path)
      parts.set(path, xml)
    }
  }
  const types = parts.get('[Content_Types].xml') ?? ''
  for (const path of entries) {
    if (path.endsWith('.xml') && path !== '[Content_Types].xml' && !types.includes(`"/${path}"`)) {
      throw new Error(`${path} has no content type`)
    }
    const mediaExt = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase()
    if (mediaExt && mediaExt !== 'xml' && mediaExt !== 'rels' && !types.includes(`Extension="${mediaExt}"`)) {
      throw new Error(`${path} has no Default content type for .${mediaExt}`)
    }
  }
  return (path) => {
    const xml = parts.get(path)
    if (xml === undefined) {
      throw new Error(`There is no ${path}`)
    }
    return xml
  }
}
