// Non-colliding docPr, numbering, and minimal missing-style helpers for insert_after fragments.
import { extractXmlAttr, scanXmlElements } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { OFFICE_REL_NS, type DocxPackage } from './pelago-docx-package'
import {
  BULLET_NUM_ID,
  DOCX_STYLES_XML,
  LIST_INDENT,
  MAX_LIST_LEVEL,
  WORD_NS,
  type NumberedList
} from './pelago-docx-styles'
import { findDirectChildSpans, findElementSpans } from './pelago-docx-xml-span'
import { OFFICE_XML_HEADER } from './pelago-office-xml'

const WORD_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml'
const BULLETS = ['\u2022', '\u2013', '\u25AA'] as const
const NUMBER_FORMATS = ['decimal', 'lowerLetter', 'lowerRoman'] as const

const STYLE_CANONICAL_NAMES: Readonly<Record<string, readonly string[]>> = {
  Normal: ['normal'],
  Heading1: ['heading 1', 'heading1'],
  Heading2: ['heading 2', 'heading2'],
  Heading3: ['heading 3', 'heading3'],
  Heading4: ['heading 4', 'heading4'],
  Title: ['title'],
  ListParagraph: ['list paragraph', 'listparagraph'],
  Quote: ['quote'],
  CodeBlock: ['code block', 'codeblock'],
  TableText: ['table text', 'tabletext'],
  Caption: ['caption'],
  InlineCode: ['inline code', 'inlinecode'],
  Hyperlink: ['hyperlink']
}

const CAPTION_STYLE_DEF =
  '<w:style w:type="paragraph" w:customStyle="1" w:styleId="Caption"><w:name w:val="Caption"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="35"/><w:qFormat/>' +
  '<w:pPr><w:spacing w:before="0" w:after="160" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0" w:firstLineChars="0"/><w:jc w:val="center"/></w:pPr>' +
  '<w:rPr><w:color w:val="64748B"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>'

export function findMaxExistingDocPrId(docXml: string): number {
  let max = 0
  scanXmlElements(docXml, new Set(['docPr', 'cNvPr']), (el) => {
    const id = Number.parseInt(extractXmlAttr(el.attrs, 'id') ?? '', 10)
    if (Number.isFinite(id) && id > max) {
      max = id
    }
  })
  return max
}

function buildNumberingLevels(kind: 'bullet' | 'ordered'): string {
  return Array.from({ length: MAX_LIST_LEVEL + 1 }, (_, level) => {
    const indent = `<w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${LIST_INDENT * (level + 1)}" w:hanging="${LIST_INDENT}"/></w:pPr>`
    return kind === 'bullet'
      ? `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="${BULLETS[level % BULLETS.length]}"/>${indent}<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:hint="default"/></w:rPr></w:lvl>`
      : `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${NUMBER_FORMATS[level % NUMBER_FORMATS.length]}"/><w:lvlText w:val="%${level + 1}."/>${indent}</w:lvl>`
  }).join('')
}

/** Allocates non-colliding numbering IDs in CT_Numbering order (abstractNum before num) only if lists are inserted. */
export function remapFragmentNumbering(
  pkg: DocxPackage,
  fragmentXml: string,
  numberedLists: readonly NumberedList[]
): string {
  const usesBullets = fragmentXml.includes(`<w:numId w:val="${BULLET_NUM_ID}"/>`)
  if (!usesBullets && numberedLists.length === 0) {
    return fragmentXml
  }
  const numPath = 'word/numbering.xml'
  let numXml = pkg.readXml(numPath)
  let maxAbstract = -1
  let maxNum = 0
  if (numXml) {
    scanXmlElements(numXml, new Set(['abstractNum', 'num']), (el) => {
      if (el.localName === 'abstractNum') {
        const id = Number.parseInt(
          extractXmlAttr(el.attrs, 'w:abstractNumId') ?? extractXmlAttr(el.attrs, 'abstractNumId') ?? '',
          10
        )
        if (Number.isFinite(id) && id > maxAbstract) {
          maxAbstract = id
        }
      } else {
        const id = Number.parseInt(
          extractXmlAttr(el.attrs, 'w:numId') ?? extractXmlAttr(el.attrs, 'numId') ?? '',
          10
        )
        if (Number.isFinite(id) && id > maxNum) {
          maxNum = id
        }
      }
    })
  } else {
    numXml = `${OFFICE_XML_HEADER}<w:numbering xmlns:w="${WORD_NS}"></w:numbering>`
    pkg.addPartRel(pkg.mainPartPath, { type: `${OFFICE_REL_NS}/numbering`, target: 'numbering.xml' })
    pkg.ensureOverrideContentType(numPath, `${WORD_TYPE}.numbering+xml`)
  }

  const newAbstracts: string[] = []
  const newNums: string[] = []
  const numIdRemap = new Map<number, number>()
  if (usesBullets) {
    const absId = ++maxAbstract
    const numId = ++maxNum
    newAbstracts.push(
      `<w:abstractNum w:abstractNumId="${absId}"><w:multiLevelType w:val="hybridMultilevel"/>${buildNumberingLevels('bullet')}</w:abstractNum>`
    )
    newNums.push(`<w:num w:numId="${numId}"><w:abstractNumId w:val="${absId}"/></w:num>`)
    numIdRemap.set(BULLET_NUM_ID, numId)
  }
  if (numberedLists.length > 0) {
    const absId = ++maxAbstract
    newAbstracts.push(
      `<w:abstractNum w:abstractNumId="${absId}"><w:multiLevelType w:val="hybridMultilevel"/>${buildNumberingLevels('ordered')}</w:abstractNum>`
    )
    for (const list of numberedLists) {
      const numId = ++maxNum
      newNums.push(
        `<w:num w:numId="${numId}"><w:abstractNumId w:val="${absId}"/><w:lvlOverride w:ilvl="${list.level}"><w:startOverride w:val="${list.start}"/></w:lvlOverride></w:num>`
      )
      numIdRemap.set(list.numId, numId)
    }
  }

  // Insert respecting CT_Numbering schema order: numPicBullet, abstractNum, num, numIdMacAtCleanup.
  let root = findElementSpans(numXml, new Set(['numbering']))[0]
  if (root?.selfClosing) {
    numXml = `${numXml.slice(0, root.start)}<${root.tagName}${root.attrs}></${root.tagName}>${numXml.slice(root.end)}`
    root = findElementSpans(numXml, new Set(['numbering']))[0]
  }
  if (root) {
    const firstAfterAbs = findDirectChildSpans(numXml, root.openEnd, root.closeStart).find(
      (c) => c.localName === 'num' || c.localName === 'numIdMacAtCleanup'
    )
    const absInsertAt = firstAfterAbs ? firstAfterAbs.start : root.closeStart
    const withAbstracts =
      numXml.slice(0, absInsertAt) + newAbstracts.join('') + numXml.slice(absInsertAt)
    const root2 = findElementSpans(withAbstracts, new Set(['numbering']))[0]!
    const firstAfterNum = findDirectChildSpans(withAbstracts, root2.openEnd, root2.closeStart).find(
      (c) => c.localName === 'numIdMacAtCleanup'
    )
    const numInsertAt = firstAfterNum ? firstAfterNum.start : root2.closeStart
    pkg.writeXml(
      numPath,
      withAbstracts.slice(0, numInsertAt) + newNums.join('') + withAbstracts.slice(numInsertAt)
    )
  }

  return fragmentXml.replace(/<w:numId w:val="(\d+)"\/>/g, (full, rawId: string) => {
    const mapped = numIdRemap.get(Number.parseInt(rawId, 10))
    return mapped !== undefined ? `<w:numId w:val="${mapped}"/>` : full
  })
}

function extractBuiltinStyleDef(styleId: string): string | null {
  if (styleId === 'Caption') {
    return CAPTION_STYLE_DEF
  }
  for (const s of findElementSpans(DOCX_STYLES_XML, new Set(['style']))) {
    if (extractXmlAttr(s.attrs, 'w:styleId') === styleId) {
      return DOCX_STYLES_XML.slice(s.start, s.end)
    }
  }
  return null
}

/** Maps inserted styles onto target styles or appends minimal missing definitions without altering existing styles. */
export function resolveAndEnsureFragmentStyles(pkg: DocxPackage, fragmentXml: string): string {
  const used = new Set<string>()
  for (const m of fragmentXml.matchAll(/<w:(?:pStyle|rStyle) w:val="([^"]+)"\/>/g)) {
    used.add(m[1]!)
  }
  if (used.size === 0) {
    return fragmentXml
  }
  const stylesPath = 'word/styles.xml'
  let stylesXml = pkg.readXml(stylesPath)
  const existingById = new Map<string, string>()
  const existingByName = new Map<string, string>()
  let defaultNormalId = 'Normal'

  if (stylesXml) {
    for (const s of findElementSpans(stylesXml, new Set(['style']))) {
      const id = extractXmlAttr(s.attrs, 'w:styleId') ?? extractXmlAttr(s.attrs, 'styleId')
      if (!id) {
        continue
      }
      existingById.set(id.toLowerCase(), id)
      const type = extractXmlAttr(s.attrs, 'w:type') ?? extractXmlAttr(s.attrs, 'type')
      const isDefault = extractXmlAttr(s.attrs, 'w:default') ?? extractXmlAttr(s.attrs, 'default')
      if (type === 'paragraph' && (isDefault === '1' || isDefault === 'true')) {
        defaultNormalId = id
      }
      const nameEl = findDirectChildSpans(stylesXml, s.openEnd, s.closeStart).find(
        (c) => c.localName === 'name'
      )
      const nameVal = nameEl
        ? (extractXmlAttr(nameEl.attrs, 'w:val') ?? extractXmlAttr(nameEl.attrs, 'val') ?? '').trim().toLowerCase()
        : ''
      if (nameVal && !existingByName.has(nameVal)) {
        existingByName.set(nameVal, id)
      }
    }
  }

  const styleRemap = new Map<string, string>()
  const toAdd: string[] = []
  for (const styleId of used) {
    const byId = existingById.get(styleId.toLowerCase())
    if (byId) {
      if (byId !== styleId) {
        styleRemap.set(styleId, byId)
      }
      continue
    }
    const aliases = STYLE_CANONICAL_NAMES[styleId] ?? [styleId.toLowerCase()]
    const byName = aliases.map((a) => existingByName.get(a)).find((v): v is string => Boolean(v))
    if (byName) {
      styleRemap.set(styleId, byName)
      continue
    }
    let def = extractBuiltinStyleDef(styleId)
    if (def) {
      if (defaultNormalId !== 'Normal') {
        def = def.replace(/<w:basedOn w:val="Normal"\/>/g, `<w:basedOn w:val="${defaultNormalId}"/>`)
        def = def.replace(/<w:next w:val="Normal"\/>/g, `<w:next w:val="${defaultNormalId}"/>`)
      }
      toAdd.push(def)
    }
  }

  if (toAdd.length > 0) {
    if (!stylesXml) {
      stylesXml = `${OFFICE_XML_HEADER}<w:styles xmlns:w="${WORD_NS}"></w:styles>`
      pkg.addPartRel(pkg.mainPartPath, { type: `${OFFICE_REL_NS}/styles`, target: 'styles.xml' })
      pkg.ensureOverrideContentType(stylesPath, `${WORD_TYPE}.styles+xml`)
    }
    const closeIdx = stylesXml.lastIndexOf('</w:styles>')
    if (closeIdx !== -1) {
      pkg.writeXml(stylesPath, `${stylesXml.slice(0, closeIdx)}${toAdd.join('')}${stylesXml.slice(closeIdx)}`)
    }
  }

  if (styleRemap.size === 0) {
    return fragmentXml
  }
  return fragmentXml.replace(
    /<w:(pStyle|rStyle) w:val="([^"]+)"\/>/g,
    (full, kind: string, val: string) => {
      const mapped = styleRemap.get(val)
      return mapped ? `<w:${kind} w:val="${mapped}"/>` : full
    }
  )
}
