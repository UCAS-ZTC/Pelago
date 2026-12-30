// Workbook package loading and byte-preserving ZIP assembly (including calcChain removal).
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import {
  isUnparsedOoxmlBinaryEntry,
  PELAGO_OOXML_MAX_COMPRESSED_BYTES,
  PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES,
  PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES,
  PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES,
  type OoxmlZipReader
} from '../pelago-grounding/pelago-ooxml-zip'
import { parseExcelWorkbookDateStyles } from '../pelago-grounding/pelago-xlsx-dates'
import { resolveXlsxWorkbookSheets } from '../pelago-grounding/pelago-xlsx-workbook-meta'
import { buildOoxmlZipBuffer, type OoxmlZipInputEntry } from '../pelago-presentations/pelago-ooxml-zip-writer'
import { OFFICE_REL_NS, OfficeInputError } from './pelago-office-xml'
import { parseWorkbookDefinedNames, patchWorkbookXml } from './pelago-xlsx-edit-charts'
import { collectPivotTableGuards } from './pelago-xlsx-edit-pivot-table'
import { EditableSheet } from './pelago-xlsx-edit-sheet'
import type { EditWorkbookState, MutableXmlPart } from './pelago-xlsx-edit-state'
import { EditableSharedStrings } from './pelago-xlsx-edit-strings'
import { EditableStyleSheet } from './pelago-xlsx-edit-styles'
import {
  appendRelationshipEntry,
  ensureContentTypeOverride,
  parsePartRelationships,
  relsPathForPart,
  removeContentTypeOverride,
  removeRelationshipEntries
} from './pelago-xlsx-xml-rels'
import { findDirectChildSpans, findRootElementSpan } from './pelago-xlsx-xml-splice'

const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml'
const SHARED_STRINGS_TYPE = `${SHEET_TYPE}.sharedStrings+xml`
const STYLES_TYPE = `${SHEET_TYPE}.styles+xml`
const WORKSHEET_TYPE = `${SHEET_TYPE}.worksheet+xml`

/** Loads all editable workbook state from an already-validated OOXML ZIP reader. */
export function loadEditWorkbookState(
  zip: OoxmlZipReader,
  wbXml: string,
  wbRelsXml: string | null,
  label: string,
  allowRefErrors: boolean
): EditWorkbookState {
  const sheetEntries = resolveXlsxWorkbookSheets(zip, wbXml)
  if (sheetEntries.length === 0) {
    throw new OfficeInputError(`"${label}" is not a valid Excel .xlsx workbook (no worksheets found).`)
  }
  const dateInfo = parseExcelWorkbookDateStyles(wbXml, zip.readXmlEntry('xl/styles.xml'))
  const sharedStrings = new EditableSharedStrings(zip.readXmlEntry('xl/sharedStrings.xml'))
  const styles = new EditableStyleSheet(wbXml, zip.readXmlEntry('xl/styles.xml'))
  const definedNames = parseWorkbookDefinedNames(wbXml)
  const pivotGuards = collectPivotTableGuards(sheetEntries, (p) => zip.readXmlEntry(p))

  const sheets: EditableSheet[] = []
  const originalSheetNamesByPath = new Map<string, string>()
  const tablesBySheetPath = new Map<string, MutableXmlPart[]>()
  const commentsBySheetPath = new Map<string, MutableXmlPart[]>()
  const threadedCommentsBySheetPath = new Map<string, MutableXmlPart[]>()
  const vmlBySheetPath = new Map<string, MutableXmlPart[]>()
  const drawingsBySheetPath = new Map<string, MutableXmlPart[]>()
  const chartsByPath = new Map<string, MutableXmlPart>()

  for (const entry of sheetEntries) {
    const xml = zip.readXmlEntry(entry.path)
    if (!xml) { continue }
    sheets.push(new EditableSheet(entry.name, entry.path, xml, sharedStrings))
    originalSheetNamesByPath.set(entry.path, entry.name)
    const rels = parsePartRelationships(zip.readXmlEntry(relsPathForPart(entry.path)), entry.path)
    const pushPart = (map: Map<string, MutableXmlPart[]>, partPath: string): void => {
      const partXml = zip.readXmlEntry(partPath)
      if (!partXml) { return }
      const list = map.get(entry.path) ?? []
      list.push({ path: partPath, xml: partXml, dirty: false })
      map.set(entry.path, list)
    }
    for (const rel of rels) {
      if (!rel.resolvedPath) { continue }
      const t = rel.type.toLowerCase()
      if (t.endsWith('/table')) { pushPart(tablesBySheetPath, rel.resolvedPath) }
      else if (t.endsWith('/comments')) { pushPart(commentsBySheetPath, rel.resolvedPath) }
      else if (t.endsWith('/threadedcomment')) { pushPart(threadedCommentsBySheetPath, rel.resolvedPath) }
      else if (t.endsWith('/vmldrawing')) { pushPart(vmlBySheetPath, rel.resolvedPath) }
      else if (t.endsWith('/drawing')) {
        pushPart(drawingsBySheetPath, rel.resolvedPath)
        const dRels = parsePartRelationships(zip.readXmlEntry(relsPathForPart(rel.resolvedPath)), rel.resolvedPath)
        for (const dRel of dRels) {
          if (dRel.resolvedPath && dRel.type.toLowerCase().endsWith('/chart') && !chartsByPath.has(dRel.resolvedPath.toLowerCase())) {
            const cXml = zip.readXmlEntry(dRel.resolvedPath)
            if (cXml) { chartsByPath.set(dRel.resolvedPath.toLowerCase(), { path: dRel.resolvedPath, xml: cXml, dirty: false }) }
          }
        }
      }
    }
  }
  for (const entryPath of zip.listEntries()) {
    if (/^xl\/charts\/chart\d+\.xml$/i.test(entryPath) && !chartsByPath.has(entryPath.toLowerCase())) {
      const cXml = zip.readXmlEntry(entryPath)
      if (cXml) { chartsByPath.set(entryPath.toLowerCase(), { path: entryPath, xml: cXml, dirty: false }) }
    }
  }

  let maxSheetId = 0
  const wbRoot = findRootElementSpan(wbXml)
  const sheetsSpan = wbRoot?.inner ? findDirectChildSpans(wbRoot.inner, new Set(['sheets']))[0] : undefined
  if (sheetsSpan?.inner) {
    for (const sEl of findDirectChildSpans(sheetsSpan.inner, new Set(['sheet']))) {
      const sid = Number.parseInt(extractXmlAttr(sEl.attrs, 'sheetId') ?? '', 10)
      if (Number.isInteger(sid) && sid > maxSheetId) { maxSheetId = sid }
    }
  }
  let maxWbRelId = 0
  for (const rel of parsePartRelationships(wbRelsXml, 'xl/workbook.xml')) {
    const m = /^rId(\d+)$/i.exec(rel.id)
    if (m) { maxWbRelId = Math.max(maxWbRelId, Number.parseInt(m[1]!, 10)) }
  }

  return {
    date1904: dateInfo.date1904,
    sheets,
    styles,
    sharedStrings,
    definedNames,
    definedNamesDirty: false,
    pivotGuards,
    tablesBySheetPath,
    commentsBySheetPath,
    threadedCommentsBySheetPath,
    vmlBySheetPath,
    drawingsBySheetPath,
    charts: [...chartsByPath.values()],
    sheetRenames: new Map(),
    originalSheetNamesByPath,
    addedSheets: [],
    usedEntryPathsLower: new Set(zip.listEntries().map((e) => e.toLowerCase())),
    maxSheetId,
    maxWbRelId,
    allowRefErrors,
    nonCellRefErrors: [],
    changeSummaries: []
  }
}

/** Rebuilds the `.xlsx` ZIP streaming unmodified entries raw (zero recompression) and deleting `calcChain.xml`. */
export function buildEditedWorkbookZip(args: {
  zip: OoxmlZipReader
  state: EditWorkbookState
  wbXmlOrig: string
  wbRelsOrig: string | null
  ctXmlOrig: string | null
  needsFullCalcOnLoad: boolean
  now?: Date
}): { bytes: Buffer; removedCalcChain: boolean } {
  const { zip, state, wbXmlOrig, wbRelsOrig, ctXmlOrig, needsFullCalcOnLoad } = args
  const origEntries = new Map<string, OoxmlZipInputEntry>()
  for (const entryPath of zip.listEntries()) {
    const raw = zip.readRawEntry(entryPath)
    if (raw) { origEntries.set(entryPath.toLowerCase(), { path: raw.path, raw }) }
  }
  const setXmlPart = (partPath: string, xml: string): void => {
    const key = partPath.toLowerCase()
    const existingPath = origEntries.get(key)?.path ?? partPath
    origEntries.set(key, { path: existingPath, data: Buffer.from(xml, 'utf8') })
  }

  for (const added of state.addedSheets) {
    for (const part of added.extraParts) { setXmlPart(part.path, part.data) }
  }
  for (const sheet of state.sheets) {
    if (sheet.dirty) { setXmlPart(sheet.path, sheet.serializeXml(state.sharedStrings)) }
  }
  for (const map of [
    state.tablesBySheetPath,
    state.commentsBySheetPath,
    state.threadedCommentsBySheetPath,
    state.vmlBySheetPath,
    state.drawingsBySheetPath
  ]) {
    for (const list of map.values()) {
      for (const part of list) { if (part.dirty) { setXmlPart(part.path, part.xml) } }
    }
  }
  for (const chart of state.charts) {
    if (chart.dirty) { setXmlPart(chart.path, chart.xml) }
  }
  if (state.styles.isDirty) { setXmlPart('xl/styles.xml', state.styles.toXml()) }
  if (state.sharedStrings.isDirty) { setXmlPart('xl/sharedStrings.xml', state.sharedStrings.toXml()) }

  let wbRels = wbRelsOrig ?? ''
  let wbRelsDirty = false
  let ctXml = ctXmlOrig ?? ''
  let ctDirty = false
  let removedCalcChain = false

  const wbRelsList = parsePartRelationships(wbRelsOrig, 'xl/workbook.xml')
  const calcChainPaths = new Set<string>(['xl/calcchain.xml'])
  for (const rel of wbRelsList) {
    if (rel.type.toLowerCase().endsWith('/calcchain') && rel.resolvedPath) {
      calcChainPaths.add(rel.resolvedPath.toLowerCase())
    }
  }
  for (const ccPath of calcChainPaths) {
    const existing = origEntries.get(ccPath)
    if (existing) {
      origEntries.delete(ccPath)
      removedCalcChain = true
      if (ctXml) {
        const res = removeContentTypeOverride(ctXml, existing.path)
        if (res.changed) { ctXml = res.xml; ctDirty = true }
      }
    }
  }
  if (wbRels) {
    const stripped = removeRelationshipEntries(wbRels, (rel) => rel.type.toLowerCase().endsWith('/calcchain'))
    if (stripped.changed) { wbRels = stripped.xml; wbRelsDirty = true; removedCalcChain = true }
  }

  if (state.sharedStrings.isDirty && !state.sharedStrings.existedOriginally) {
    state.maxWbRelId += 1
    if (wbRels) {
      wbRels = appendRelationshipEntry(wbRels, {
        id: `rId${state.maxWbRelId}`,
        type: `${OFFICE_REL_NS}/sharedStrings`,
        target: 'sharedStrings.xml'
      })
      wbRelsDirty = true
    }
    if (ctXml) { ctXml = ensureContentTypeOverride(ctXml, '/xl/sharedStrings.xml', SHARED_STRINGS_TYPE); ctDirty = true }
  }
  if (state.styles.isDirty && !state.styles.existedOriginally) {
    state.maxWbRelId += 1
    if (wbRels) {
      wbRels = appendRelationshipEntry(wbRels, {
        id: `rId${state.maxWbRelId}`,
        type: `${OFFICE_REL_NS}/styles`,
        target: 'styles.xml'
      })
      wbRelsDirty = true
    }
    if (ctXml) { ctXml = ensureContentTypeOverride(ctXml, '/xl/styles.xml', STYLES_TYPE); ctDirty = true }
  }
  for (const added of state.addedSheets) {
    if (wbRels) {
      wbRels = appendRelationshipEntry(wbRels, {
        id: added.rId,
        type: `${OFFICE_REL_NS}/worksheet`,
        target: added.path.replace(/^xl\//i, '')
      })
      wbRelsDirty = true
    }
    if (ctXml) { ctXml = ensureContentTypeOverride(ctXml, `/${added.path}`, WORKSHEET_TYPE); ctDirty = true }
    for (const [partName, type] of added.extraContentTypes) {
      if (ctXml) { ctXml = ensureContentTypeOverride(ctXml, partName, type); ctDirty = true }
    }
  }

  const wbPatched = patchWorkbookXml({
    wbXml: wbXmlOrig,
    sheetRenames: state.sheetRenames,
    addedSheets: state.addedSheets,
    definedNames: state.definedNames,
    definedNamesDirty: state.definedNamesDirty,
    setFullCalcOnLoad: needsFullCalcOnLoad
  })
  if (wbPatched.changed) { setXmlPart('xl/workbook.xml', wbPatched.xml) }
  if (wbRelsDirty) { setXmlPart('xl/_rels/workbook.xml.rels', wbRels) }
  if (ctDirty) { setXmlPart('[Content_Types].xml', ctXml) }

  const zipEntries: OoxmlZipInputEntry[] = [...origEntries.values()]
  let totalUncomp = 0
  let totalXmlUncomp = 0
  for (const entry of zipEntries) {
    const size = entry.raw
      ? entry.raw.uncompressedSize
      : typeof entry.data === 'string'
        ? Buffer.byteLength(entry.data, 'utf8')
        : entry.data.byteLength
    totalUncomp += size
    if (totalUncomp > PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new OfficeInputError(
        `Edited workbook exceeds the ${PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES} byte uncompressed size limit.`
      )
    }
    if (!isUnparsedOoxmlBinaryEntry(entry.path)) {
      if (size > PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES) {
        throw new OfficeInputError(
          `The edited workbook part "${entry.path}" exceeds the ${PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES} byte uncompressed size limit.`
        )
      }
      totalXmlUncomp += size
      if (totalXmlUncomp > PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES) {
        throw new OfficeInputError(
          `Edited workbook exceeds the ${PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES} byte XML size limit.`
        )
      }
    }
  }
  const bytes = buildOoxmlZipBuffer(zipEntries, args.now ?? new Date())
  if (bytes.byteLength > PELAGO_OOXML_MAX_COMPRESSED_BYTES) {
    throw new OfficeInputError(
      `The edited workbook has ${bytes.byteLength} bytes; the limit is ${PELAGO_OOXML_MAX_COMPRESSED_BYTES}.`
    )
  }
  return { bytes, removedCalcChain }
}
