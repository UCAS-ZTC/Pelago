// Pre-open security inspector for Word (.docx) packages before handing a temp copy to local Microsoft Word.
import { isEncryptedOle2OfficeBuffer } from '../pelago-grounding/pelago-document-source-constants'
import { decodeXmlEntities, scanXmlElements } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { openOoxmlZipArchive, type OoxmlZipReader } from '../pelago-grounding/pelago-ooxml-zip'

export type DocxWordSafetyCategory =
  | 'encrypted'
  | 'macro'
  | 'external_rel'
  | 'embedded_active'
  | 'invalid'

export type DocxWordSafetyResult =
  | { safe: true }
  | { safe: false; category: DocxWordSafetyCategory; reason: string }

const ALLOWED_EXTERNAL_HYPERLINK_TYPES = new Set([
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink'.toLowerCase(),
  'http://purl.oclc.org/ooxml/officeDocument/relationships/hyperlink'.toLowerCase()
])

const SAFE_EXTERNAL_HYPERLINK_SCHEME_RE = /^(?:https?:\/\/|mailto:|#)/i
const MACRO_ENTRY_RE = /(?:^|\/)(?:vba(?:project|data|projectsignature)\.|macros\/)/i
const ACTIVEX_ENTRY_RE = /(?:^|\/)activex\//i
const UNSAFE_EMBEDDING_ENTRY_RE =
  /(?:^|\/)embeddings\/.+\.(?:bin|exe|scr|bat|cmd|ps1|vbs|js|hta|msi|dll|ocx|docm|xlsm|pptm|dotm)$/i
const ENCRYPTED_ENTRY_RE = /^(?:encryptedpackage|encryptioninfo|dataspaces\/)/i
const RELS_ENTRY_RE = /\.rels$/i
const XML_PART_SCAN_RE = /^word\/(?:document|header\d+|footer\d+|footnotes|endnotes)\.xml$/i
const CONTENT_TYPES_MACRO_RE = /(?:macroenabled|vbaproject|vbadata)/i
const CONTENT_TYPES_ACTIVE_RE = /(?:activex|oleobject)/i
const DANGEROUS_FIELD_INSTR_RE =
  /^\s*(?:dde|ddeauto|includetext|includepicture|link|import|rd)(?:\s|$|")/i

const CONTENT_TYPE_TAGS = new Set(['Default', 'Override'])
const REL_TAGS = new Set(['Relationship'])
const BODY_SAFETY_TAGS = new Set(['altChunk', 'OLEObject', 'control', 'p', 'fldSimple'])
const PARA_FIELD_TAGS = new Set(['fldChar', 'instrText', 'fldSimple', 'altChunk', 'OLEObject', 'control'])
const SETTINGS_SAFETY_TAGS = new Set(['attachedTemplate', 'mailMerge'])

function extractAttrCaseInsensitive(attrs: string, targetName: string): string | null {
  const want = targetName.toLowerCase()
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match: RegExpExecArray | null
  while ((match = re.exec(attrs)) !== null) {
    const rawName = match[1]!
    const local = rawName.includes(':') ? rawName.slice(rawName.lastIndexOf(':') + 1) : rawName
    if (rawName.toLowerCase() === want || local.toLowerCase() === want) {
      return decodeXmlEntities(match[2] ?? match[3] ?? '')
    }
  }
  return null
}

function shortRelationshipKind(typeUri: string): string {
  const slash = typeUri.lastIndexOf('/')
  const tail = slash !== -1 ? typeUri.slice(slash + 1) : typeUri
  return tail.trim() || 'unknown'
}

function inspectContentTypes(zip: OoxmlZipReader): DocxWordSafetyResult {
  const xml = zip.readXmlEntry('[Content_Types].xml')
  if (!xml) {
    return { safe: false, category: 'invalid', reason: 'the package is missing [Content_Types].xml' }
  }
  let failure: DocxWordSafetyResult | null = null
  scanXmlElements(xml, CONTENT_TYPE_TAGS, (el) => {
    const ct = extractAttrCaseInsensitive(el.attrs, 'ContentType') ?? ''
    if (CONTENT_TYPES_MACRO_RE.test(ct)) {
      failure = { safe: false, category: 'macro', reason: 'it contains macros or macro-enabled content' }
      return false
    }
    if (CONTENT_TYPES_ACTIVE_RE.test(ct)) {
      failure = { safe: false, category: 'embedded_active', reason: 'it contains ActiveX or embedded OLE objects' }
      return false
    }
    return true
  })
  return failure ?? { safe: true }
}

function inspectRelationships(zip: OoxmlZipReader, entries: readonly string[]): DocxWordSafetyResult {
  for (const entry of entries) {
    if (!RELS_ENTRY_RE.test(entry)) {
      continue
    }
    const xml = zip.readXmlEntry(entry)
    if (xml === null) {
      return { safe: false, category: 'invalid', reason: `relationship file "${entry}" could not be read` }
    }
    let failure: DocxWordSafetyResult | null = null
    scanXmlElements(xml, REL_TAGS, (el) => {
      const typeRaw = (extractAttrCaseInsensitive(el.attrs, 'Type') ?? '').trim()
      const typeLower = typeRaw.toLowerCase()
      const targetMode = (extractAttrCaseInsensitive(el.attrs, 'TargetMode') ?? '').trim().toLowerCase()
      const target = (extractAttrCaseInsensitive(el.attrs, 'Target') ?? '').trim()
      const kind = shortRelationshipKind(typeRaw)

      if (typeLower.endsWith('/vbaproject') || typeLower.endsWith('/vbadata')) {
        failure = { safe: false, category: 'macro', reason: 'it contains macros' }
        return false
      }
      if (typeLower.endsWith('/activex') || typeLower.endsWith('/control')) {
        failure = { safe: false, category: 'embedded_active', reason: 'it contains an ActiveX control' }
        return false
      }
      if (typeLower.endsWith('/oleobject')) {
        failure = { safe: false, category: 'embedded_active', reason: 'it contains an embedded or linked OLE object' }
        return false
      }
      if (typeLower.endsWith('/afchunk')) {
        failure = { safe: false, category: 'embedded_active', reason: 'it contains an altChunk embedded content block' }
        return false
      }
      if (typeLower.endsWith('/attachedtemplate')) {
        failure = { safe: false, category: 'external_rel', reason: 'it references an external or attached template' }
        return false
      }
      if (typeLower.endsWith('/subdocument') || typeLower.endsWith('/frame') || typeLower.endsWith('/externallink')) {
        failure = { safe: false, category: 'external_rel', reason: `it links to external content (${kind})` }
        return false
      }
      if (targetMode === 'external') {
        if (!ALLOWED_EXTERNAL_HYPERLINK_TYPES.has(typeLower)) {
          failure = { safe: false, category: 'external_rel', reason: `it links to external content (${kind})` }
          return false
        }
        if (!SAFE_EXTERNAL_HYPERLINK_SCHEME_RE.test(target)) {
          failure = {
            safe: false,
            category: 'external_rel',
            reason: 'it contains a non-web external hyperlink target'
          }
          return false
        }
      }
      return true
    })
    if (failure) {
      return failure
    }
  }
  return { safe: true }
}

function inspectXmlPartForActiveContent(xml: string): DocxWordSafetyResult {
  let failure: DocxWordSafetyResult | null = null
  const checkFieldInstruction = (instr: string): boolean => {
    if (DANGEROUS_FIELD_INSTR_RE.test(instr)) {
      failure = {
        safe: false,
        category: 'external_rel',
        reason: 'it contains an external or dynamic field code (DDE/INCLUDE/LINK)'
      }
      return false
    }
    return true
  }

  scanXmlElements(xml, BODY_SAFETY_TAGS, (el) => {
    if (el.localName === 'altChunk') {
      failure = { safe: false, category: 'embedded_active', reason: 'it contains an altChunk content block' }
      return false
    }
    if (el.localName === 'OLEObject') {
      failure = { safe: false, category: 'embedded_active', reason: 'it contains an embedded OLE object' }
      return false
    }
    if (el.localName === 'control') {
      failure = { safe: false, category: 'embedded_active', reason: 'it contains an ActiveX control' }
      return false
    }
    if (el.localName === 'fldSimple') {
      const instr = extractAttrCaseInsensitive(el.attrs, 'instr') ?? ''
      return checkFieldInstruction(instr)
    }
    if (el.localName === 'p' && el.inner) {
      let fieldBuf = ''
      scanXmlElements(el.inner, PARA_FIELD_TAGS, (child) => {
        if (child.localName === 'altChunk') {
          failure = { safe: false, category: 'embedded_active', reason: 'it contains an altChunk content block' }
          return false
        }
        if (child.localName === 'OLEObject') {
          failure = { safe: false, category: 'embedded_active', reason: 'it contains an embedded OLE object' }
          return false
        }
        if (child.localName === 'control') {
          failure = { safe: false, category: 'embedded_active', reason: 'it contains an ActiveX control' }
          return false
        }
        if (child.localName === 'fldSimple') {
          return checkFieldInstruction(extractAttrCaseInsensitive(child.attrs, 'instr') ?? '')
        }
        if (child.localName === 'fldChar') {
          const kind = (extractAttrCaseInsensitive(child.attrs, 'fldCharType') ?? '').toLowerCase()
          if (kind === 'begin') {
            fieldBuf = ''
          } else if (kind === 'separate' || kind === 'end') {
            if (fieldBuf && !checkFieldInstruction(fieldBuf)) {
              return false
            }
            fieldBuf = ''
          }
        } else if (child.localName === 'instrText' && child.inner) {
          fieldBuf += decodeXmlEntities(child.inner)
        }
        return true
      })
      if (!failure && fieldBuf) {
        checkFieldInstruction(fieldBuf)
      }
      if (failure) {
        return false
      }
    }
    return true
  })
  return failure ?? { safe: true }
}

function inspectSettingsXml(zip: OoxmlZipReader): DocxWordSafetyResult {
  const xml = zip.readXmlEntry('word/settings.xml')
  if (!xml) {
    return { safe: true }
  }
  let failure: DocxWordSafetyResult | null = null
  scanXmlElements(xml, SETTINGS_SAFETY_TAGS, (el) => {
    if (el.localName === 'attachedTemplate') {
      failure = { safe: false, category: 'external_rel', reason: 'it references an attached template' }
      return false
    }
    if (el.localName === 'mailMerge') {
      failure = { safe: false, category: 'external_rel', reason: 'it contains a mail-merge external data source' }
      return false
    }
    return true
  })
  return failure ?? { safe: true }
}

/** Fail-closed security check before handing a `.docx` copy to local Word for pagination. */
export function inspectDocxForWordOpen(
  data: Uint8Array,
  label = 'document.docx'
): DocxWordSafetyResult {
  const buf = Buffer.isBuffer(data)
    ? data
    : Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (isEncryptedOle2OfficeBuffer(buf)) {
    return { safe: false, category: 'encrypted', reason: 'it is encrypted or password-protected' }
  }
  let zip: OoxmlZipReader
  try {
    zip = openOoxmlZipArchive(buf, label)
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    if (/encrypted|password/i.test(msg)) {
      return { safe: false, category: 'encrypted', reason: 'it is encrypted or password-protected' }
    }
    return { safe: false, category: 'invalid', reason: `the file package is invalid (${msg})` }
  }
  if (!zip.hasEntry('word/document.xml') || !zip.validateAllEntriesSafe()) {
    return { safe: false, category: 'invalid', reason: 'the file is not a valid safe .docx document' }
  }

  const entries = zip.listEntries()
  for (const entry of entries) {
    if (ENCRYPTED_ENTRY_RE.test(entry)) {
      return { safe: false, category: 'encrypted', reason: 'it is encrypted or password-protected' }
    }
    if (MACRO_ENTRY_RE.test(entry)) {
      return { safe: false, category: 'macro', reason: 'it contains macros' }
    }
    if (ACTIVEX_ENTRY_RE.test(entry)) {
      return { safe: false, category: 'embedded_active', reason: 'it contains an ActiveX control' }
    }
    if (UNSAFE_EMBEDDING_ENTRY_RE.test(entry)) {
      return { safe: false, category: 'embedded_active', reason: 'it contains an embedded OLE/binary object' }
    }
  }

  try {
    const ctCheck = inspectContentTypes(zip)
    if (!ctCheck.safe) {
      return ctCheck
    }
    const relCheck = inspectRelationships(zip, entries)
    if (!relCheck.safe) {
      return relCheck
    }
    const settingsCheck = inspectSettingsXml(zip)
    if (!settingsCheck.safe) {
      return settingsCheck
    }
    for (const entry of entries) {
      if (!XML_PART_SCAN_RE.test(entry)) {
        continue
      }
      const xml = zip.readXmlEntry(entry)
      if (xml) {
        const xmlCheck = inspectXmlPartForActiveContent(xml)
        if (!xmlCheck.safe) {
          return xmlCheck
        }
      }
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return { safe: false, category: 'invalid', reason: `package XML safety check failed (${msg})` }
  }

  return { safe: true }
}
