// Pre-open security inspector for Word (.docx) packages before handing a temp copy to local Microsoft Word.
import { isEncryptedOle2OfficeBuffer } from '../pelago-grounding/pelago-document-source-constants'
import { scanXmlElements } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { openOoxmlZipArchive, type OoxmlZipReader } from '../pelago-grounding/pelago-ooxml-zip'
import {
  extractAttrCaseInsensitive,
  inspectXmlPartForActiveContent
} from './pelago-docx-word-safety-xml'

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
const NON_LOCAL_TARGET_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|\\\\)/i
const MACRO_ENTRY_RE = /(?:^|\/)(?:vba(?:project|data|projectsignature)\.|macros\/)/i
const ACTIVEX_ENTRY_RE = /(?:^|\/)activex\//i
const WEBEXT_ENTRY_RE = /(?:^|\/)webextensions\//i
const UNSAFE_EMBEDDING_ENTRY_RE =
  /(?:^|\/)embeddings\/.+\.(?:bin|exe|scr|bat|cmd|ps1|vbs|js|hta|msi|dll|ocx|docm|xlsm|pptm|dotm)$/i
const ENCRYPTED_ENTRY_RE = /^(?:encryptedpackage|encryptioninfo|dataspaces\/)/i
const RELS_ENTRY_RE = /\.rels$/i
const XML_ENTRY_RE = /\.xml$/i
const CONTENT_TYPES_MACRO_RE = /(?:macroenabled|vbaproject|vbadata)/i
const CONTENT_TYPES_ACTIVE_RE = /(?:activex|oleobject|webextension)/i

const CONTENT_TYPE_TAGS = new Set(['Default', 'Override'])
const REL_TAGS = new Set(['Relationship'])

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
  let seen = 0
  scanXmlElements(xml, CONTENT_TYPE_TAGS, (el) => {
    seen += 1
    if (seen >= 200_000) {
      failure = { safe: false, category: 'invalid', reason: '[Content_Types].xml exceeds safe element limit' }
      return false
    }
    const ct = extractAttrCaseInsensitive(el.attrs, 'ContentType') ?? ''
    if (CONTENT_TYPES_MACRO_RE.test(ct)) {
      failure = { safe: false, category: 'macro', reason: 'it contains macros or macro-enabled content' }
      return false
    }
    if (CONTENT_TYPES_ACTIVE_RE.test(ct)) {
      failure = { safe: false, category: 'embedded_active', reason: 'it contains ActiveX, OLE, or Web Add-in content' }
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
    let seen = 0
    scanXmlElements(xml, REL_TAGS, (el) => {
      seen += 1
      if (seen >= 200_000) {
        failure = { safe: false, category: 'invalid', reason: `relationship file "${entry}" exceeds safe element limit` }
        return false
      }
      const typeRaw = (extractAttrCaseInsensitive(el.attrs, 'Type') ?? '').trim()
      const typeLower = typeRaw.toLowerCase()
      const targetMode = (extractAttrCaseInsensitive(el.attrs, 'TargetMode') ?? '').trim().toLowerCase()
      const target = (extractAttrCaseInsensitive(el.attrs, 'Target') ?? '').trim()
      const kind = shortRelationshipKind(typeRaw)

      if (
        typeLower.endsWith('/vbaproject') ||
        typeLower.endsWith('/vbadata') ||
        typeLower.endsWith('/vbaprojectsignature')
      ) {
        failure = { safe: false, category: 'macro', reason: 'it contains macros' }
        return false
      }
      if (typeLower.endsWith('/activex') || typeLower.endsWith('/control')) {
        failure = { safe: false, category: 'embedded_active', reason: 'it contains an ActiveX control' }
        return false
      }
      if (typeLower.endsWith('/webextension') || typeLower.endsWith('/taskpanes')) {
        failure = { safe: false, category: 'embedded_active', reason: 'it contains an Office Web Add-in' }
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
      if (
        typeLower.endsWith('/subdocument') ||
        typeLower.endsWith('/frame') ||
        typeLower.endsWith('/externallink') ||
        typeLower.endsWith('/mailmergesource')
      ) {
        failure = { safe: false, category: 'external_rel', reason: `it links to external content (${kind})` }
        return false
      }
      if (targetMode === 'external' || NON_LOCAL_TARGET_RE.test(target)) {
        if (!ALLOWED_EXTERNAL_HYPERLINK_TYPES.has(typeLower) || targetMode !== 'external') {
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
    if (WEBEXT_ENTRY_RE.test(entry)) {
      return { safe: false, category: 'embedded_active', reason: 'it contains an Office Web Add-in' }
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
    // Inspect EVERY XML entry in the package (closes custom officeDocument parts, comments.xml, custom settings, and XXE in styles.xml).
    for (const entry of entries) {
      if (!XML_ENTRY_RE.test(entry) || entry.toLowerCase() === '[content_types].xml') {
        continue
      }
      const xml = zip.readXmlEntry(entry)
      if (xml === null) {
        return { safe: false, category: 'invalid', reason: `XML part "${entry}" could not be read` }
      }
      const xmlCheck = inspectXmlPartForActiveContent(xml)
      if (!xmlCheck.safe) {
        return xmlCheck
      }
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return { safe: false, category: 'invalid', reason: `package XML safety check failed (${msg})` }
  }

  return { safe: true }
}
