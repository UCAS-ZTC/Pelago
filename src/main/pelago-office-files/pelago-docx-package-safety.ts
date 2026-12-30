// XML decoding, macro detection, and uncompressed size-budget guards for in-memory DocxPackage operations.
import {
  assertSafeOoxmlXml,
  isUnparsedOoxmlBinaryEntry,
  PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES,
  PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES
} from '../pelago-grounding/pelago-ooxml-zip'
import { parseOoxmlRels } from './pelago-docx-package-rels'
import { OfficeInputError } from './pelago-office-xml'

const MACRO_PART_RE = /(?:^|\/)(?:vba(?:project|data|projectsignature)\.|macros\/)/i
const MACRO_CONTENT_TYPE_RE = /macroEnabled|vbaProject|vbaData/i
const MACRO_REL_TYPE_RE = /\/(?:vbaproject|vbadata|vbaprojectsignature)$/i

export function decodeDocxXmlBuffer(raw: Uint8Array, entryName: string): string {
  let xml: string
  if (raw.byteLength >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
    xml = new TextDecoder('utf-8', { fatal: false }).decode(raw.subarray(3))
  } else if (raw.byteLength >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
    xml = new TextDecoder('utf-16le', { fatal: false }).decode(raw.subarray(2))
  } else if (raw.byteLength >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
    xml = new TextDecoder('utf-16be', { fatal: false }).decode(raw.subarray(2))
  } else {
    xml = new TextDecoder('utf-8', { fatal: false }).decode(raw)
  }
  assertSafeOoxmlXml(xml, entryName)
  return xml
}

export function assertDocxEntryNamesNotMacro(names: readonly string[], label: string): void {
  if (names.some((name) => MACRO_PART_RE.test(name))) {
    throw new OfficeInputError(
      `"${label}" contains macros (VBA) and cannot be edited safely. Remove macros in Word and save as a standard .docx file first.`
    )
  }
}

export function assertDocxEntriesNotMacro(
  names: readonly string[],
  read: (path: string) => Uint8Array | null,
  label: string
): void {
  const contentTypes = names.find((name) => name.toLowerCase() === '[content_types].xml')
  const typeBytes = contentTypes ? read(contentTypes) : null
  if (contentTypes && typeBytes && MACRO_CONTENT_TYPE_RE.test(decodeDocxXmlBuffer(typeBytes, contentTypes))) {
    throw new OfficeInputError(
      `"${label}" is macro-enabled and cannot be edited safely. Save it as a standard .docx file in Word first.`
    )
  }
  for (const name of names) {
    const bytes = name.toLowerCase().endsWith('.rels') ? read(name) : null
    if (bytes && parseOoxmlRels(decodeDocxXmlBuffer(bytes, name)).some((r) => MACRO_REL_TYPE_RE.test(r.type))) {
      throw new OfficeInputError(
        `"${label}" contains macros (VBA) and cannot be edited safely. Remove macros in Word and save as a standard .docx file first.`
      )
    }
  }
}

export function assertDocxWriteXmlBudget(
  cleanPath: string,
  key: string,
  nextBytes: Uint8Array,
  entries: ReadonlyMap<
    string,
    { path: string; bytes?: Uint8Array; raw?: { uncompressedSize: number }; deleted: boolean }
  >
): void {
  if (nextBytes.byteLength > PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES) {
    throw new OfficeInputError(
      `Edited Word document part "${cleanPath}" exceeds the ${PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES} byte size limit.`
    )
  }
  let total = nextBytes.byteLength
  for (const [k, entry] of entries) {
    // Photos may be large; what is read as text keeps its own, lower limit.
    if (k !== key && !entry.deleted && !isUnparsedOoxmlBinaryEntry(entry.path)) {
      total += entry.bytes?.byteLength ?? entry.raw?.uncompressedSize ?? 0
    }
  }
  if (total > PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES) {
    throw new OfficeInputError(
      `Edited Word document exceeds the ${PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES} byte uncompressed size limit.`
    )
  }
}
