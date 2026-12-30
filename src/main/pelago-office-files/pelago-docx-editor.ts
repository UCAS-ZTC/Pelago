// Orchestrates atomic, in-order editing of an existing Word (.docx) buffer while preserving untouched parts byte-for-byte.
import {
  analyzeDocxParts,
  estimatedDocxPageCount,
  formatDocxFillSummary,
  formatDocxLayoutSummary,
  formatDocxPageSummary,
  formatDocxPicturesLine,
  formatDocxWordCount,
  type DocxMetrics
} from '../pelago-grounding/pelago-docx-metrics'
import type { DocxPicturePartInput } from '../pelago-grounding/pelago-docx-picture-scan'
import type { DocxImageAsset } from './pelago-docx-image-codec'
import { applyDocxInsertAfter, parseInsertMarkdown } from './pelago-docx-insert'
import { applyDocxLayoutChange } from './pelago-docx-layout-edit'
import { refreshFooterNumPagesCache } from './pelago-docx-page-xml'
import { DocxPackage, relsPathForPart } from './pelago-docx-package'
import { applyDocxPictureChange, type DocxPictureChange } from './pelago-docx-pictures'
import { applyDocxDelete } from './pelago-docx-delete'
import { applyDocxReplace } from './pelago-docx-replace'
import { OfficeInputError } from './pelago-office-xml'

const MAX_EDIT_CHANGES = 200

export type DocxEditChange =
  | { kind: 'replace'; replace: string; with: string; all?: boolean }
  | { kind: 'delete'; delete: string }
  | { kind: 'insert_after'; insert_after: string; markdown: string }
  | ({ kind: 'picture' } & DocxPictureChange)
  | { kind: 'layout'; layout: Record<string, unknown> }

export type DocxEditResult = {
  bytes: Buffer
  applied: string[]
  notes: string[]
  metrics: DocxMetrics
}

function assertAllowedKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  label: string,
  index: number
): void {
  const extra = Object.keys(obj).filter((k) => !allowed.has(k))
  if (extra.length > 0) {
    throw new OfficeInputError(
      `Change #${index} (${label}): unsupported field(s) ${extra.map((k) => `"${k}"`).join(', ')}.`
    )
  }
}

/** Validates and normalizes the `changes` array before touching disk or opening the document. */
export function parseEditDocumentChanges(raw: unknown): DocxEditChange[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new OfficeInputError('"changes" must be a non-empty array of edit objects.')
  }
  if (raw.length > MAX_EDIT_CHANGES) {
    throw new OfficeInputError(`"changes" has ${raw.length} items; at most ${MAX_EDIT_CHANGES} are allowed per call.`)
  }
  return raw.map((item, idx) => {
    const n = idx + 1
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new OfficeInputError(`Change #${n}: must be a JSON object.`)
    }
    const obj = item as Record<string, unknown>
    const opKeys = ['replace', 'delete', 'insert_after', 'picture', 'layout'].filter((k) =>
      Object.hasOwn(obj, k)
    )
    // Special case: picture op may carry `"delete": true`.
    const isPictureDelete = opKeys.length === 2 && opKeys.includes('picture') && opKeys.includes('delete')
    if (opKeys.length === 0 || (opKeys.length > 1 && !isPictureDelete)) {
      throw new OfficeInputError(
        `Change #${n}: specify exactly one operation ("replace", "delete", "insert_after", "picture", or "layout").`
      )
    }
    if (Object.hasOwn(obj, 'replace')) {
      assertAllowedKeys(obj, new Set(['replace', 'with', 'all']), 'replace', n)
      if (typeof obj.replace !== 'string' || !obj.replace) {
        throw new OfficeInputError(`Change #${n} (replace): "replace" must be a non-empty string.`)
      }
      if (typeof obj.with !== 'string') {
        throw new OfficeInputError(`Change #${n} (replace): "with" must be a string.`)
      }
      if (obj.all !== undefined && typeof obj.all !== 'boolean') {
        throw new OfficeInputError(`Change #${n} (replace): "all" must be true or false.`)
      }
      return { kind: 'replace', replace: obj.replace, with: obj.with, ...(obj.all ? { all: true } : {}) }
    }
    if (Object.hasOwn(obj, 'picture')) {
      assertAllowedKeys(obj, new Set(['picture', 'width', 'height', 'replace_with', 'delete']), 'picture', n)
      if (typeof obj.picture !== 'number' && typeof obj.picture !== 'string') {
        throw new OfficeInputError(
          `Change #${n} (picture): "picture" must be a 1-based number or a filename/alt-text string.`
        )
      }
      const hasDelete = obj.delete === true
      if (obj.delete !== undefined && typeof obj.delete !== 'boolean') {
        throw new OfficeInputError(`Change #${n} (picture): "delete" must be true or false.`)
      }
      const hasWidth = obj.width !== undefined
      const hasHeight = obj.height !== undefined
      const hasReplace = obj.replace_with !== undefined
      if (hasDelete && (hasWidth || hasHeight || hasReplace)) {
        throw new OfficeInputError(`Change #${n} (picture): "delete": true cannot be combined with width/height/replace_with.`)
      }
      if (!hasDelete && !hasWidth && !hasHeight && !hasReplace) {
        throw new OfficeInputError(
          `Change #${n} (picture): specify width, height, replace_with, or delete: true.`
        )
      }
      if (hasWidth && typeof obj.width !== 'string') {
        throw new OfficeInputError(`Change #${n} (picture): "width" must be a string with unit, e.g. "7cm".`)
      }
      if (hasHeight && typeof obj.height !== 'string') {
        throw new OfficeInputError(`Change #${n} (picture): "height" must be a string with unit, e.g. "5cm".`)
      }
      if (hasReplace && (typeof obj.replace_with !== 'string' || !obj.replace_with.trim())) {
        throw new OfficeInputError(`Change #${n} (picture): "replace_with" must be a non-empty local image path.`)
      }
      return {
        kind: 'picture',
        picture: obj.picture,
        ...(hasWidth ? { width: obj.width as string } : {}),
        ...(hasHeight ? { height: obj.height as string } : {}),
        ...(hasReplace ? { replace_with: (obj.replace_with as string).trim() } : {}),
        ...(hasDelete ? { delete: true } : {})
      }
    }
    if (Object.hasOwn(obj, 'delete')) {
      assertAllowedKeys(obj, new Set(['delete']), 'delete', n)
      if (typeof obj.delete !== 'string' || !obj.delete.trim()) {
        throw new OfficeInputError(`Change #${n} (delete): "delete" must be a non-empty text string.`)
      }
      return { kind: 'delete', delete: obj.delete }
    }
    if (Object.hasOwn(obj, 'insert_after')) {
      assertAllowedKeys(obj, new Set(['insert_after', 'markdown']), 'insert_after', n)
      if (typeof obj.insert_after !== 'string' || !obj.insert_after.trim()) {
        throw new OfficeInputError(`Change #${n} (insert_after): "insert_after" must be paragraph text, "start", or "end".`)
      }
      if (typeof obj.markdown !== 'string' || !obj.markdown.trim()) {
        throw new OfficeInputError(`Change #${n} (insert_after): "markdown" must be a non-empty string.`)
      }
      return { kind: 'insert_after', insert_after: obj.insert_after, markdown: obj.markdown }
    }
    assertAllowedKeys(obj, new Set(['layout']), 'layout', n)
    if (!obj.layout || typeof obj.layout !== 'object' || Array.isArray(obj.layout)) {
      throw new OfficeInputError(`Change #${n} (layout): "layout" must be an object of layout settings.`)
    }
    return { kind: 'layout', layout: obj.layout as Record<string, unknown> }
  })
}

/** Collects every external local image path referenced by `insert_after` Markdown and `picture.replace_with`. */
export function collectEditDocumentImagePaths(changes: readonly DocxEditChange[]): string[] {
  const urls: string[] = []
  for (const ch of changes) {
    if (ch.kind === 'insert_after') {
      urls.push(...parseInsertMarkdown(ch.markdown).imageUrls)
    } else if (ch.kind === 'picture' && ch.replace_with) {
      urls.push(ch.replace_with)
    }
  }
  return urls
}

/** Applies all changes sequentially in memory and returns the updated `.docx` buffer only if every change succeeds. */
export function editDocxBytes(
  rawBytes: Uint8Array,
  changes: readonly DocxEditChange[],
  options: {
    label?: string
    now?: Date
    images?: ReadonlyMap<string, DocxImageAsset>
  } = {}
): DocxEditResult {
  const pkg = DocxPackage.open(rawBytes, options.label ?? 'document.docx')
  const loadedImages = options.images ?? new Map<string, DocxImageAsset>()
  const applied: string[] = []
  const notes: string[] = []
  const writtenFooterParts = new Set<string>()

  for (let i = 0; i < changes.length; i += 1) {
    const n = i + 1
    const ch = changes[i]!
    switch (ch.kind) {
      case 'replace':
        applied.push(`${n}. ${applyDocxReplace(pkg, n, ch)}`)
        break
      case 'delete':
        applied.push(`${n}. ${applyDocxDelete(pkg, n, ch.delete)}`)
        break
      case 'insert_after':
        applied.push(`${n}. ${applyDocxInsertAfter(pkg, n, ch, loadedImages)}`)
        break
      case 'picture':
        applied.push(`${n}. ${applyDocxPictureChange(pkg, n, ch, loadedImages)}`)
        break
      case 'layout': {
        const res = applyDocxLayoutChange(pkg, n, ch.layout)
        applied.push(`${n}. ${res.summary}`)
        notes.push(...res.notes)
        res.writtenFooterParts.forEach((p) => writtenFooterParts.add(p))
        break
      }
    }
  }

  const readHfParts = (kind: 'header' | 'footer'): DocxPicturePartInput[] =>
    pkg.listHeaderFooterParts(kind).flatMap((partPath) => {
      const xml = pkg.readXml(partPath)
      return xml ? [{ partPath, xml, relsXml: pkg.readXml(relsPathForPart(partPath)) }] : []
    })
  const headerParts = readHfParts('header')
  let footerParts = readHfParts('footer')
  // Pass appXml: null so post-edit page counts reflect the updated layout rather than stale pre-edit Word metadata.
  const metrics = analyzeDocxParts({
    docXml: pkg.readXml(pkg.mainPartPath) ?? '',
    docRelsXml: pkg.readXml(relsPathForPart(pkg.mainPartPath)),
    stylesXml: pkg.readXml('word/styles.xml'),
    appXml: null,
    headerXmls: headerParts.map((p) => p.xml),
    footerXmls: footerParts.map((p) => p.xml),
    headerParts,
    footerParts
  })
  if (writtenFooterParts.size > 0) {
    const finalPages = estimatedDocxPageCount(metrics.pages)
    for (const partPath of writtenFooterParts) {
      const current = pkg.readXml(partPath)
      if (current) {
        pkg.writeXml(partPath, refreshFooterNumPagesCache(current, finalPages))
      }
    }
    footerParts = readHfParts('footer')
  }
  const bytes = pkg.toBuffer(options.now)
  return { bytes, applied, notes, metrics }
}

/** Formats the concise post-edit report matching create_document's layout/page/picture lines. */
export function formatDocxEditReport(args: {
  displayPath: string
  savedAsNew: boolean
  result: DocxEditResult
  shrunkCount: number
}): string {
  const { displayPath, savedAsNew, result, shrunkCount } = args
  const { bytes, applied, metrics } = result
  const header = `${savedAsNew ? 'Saved edited' : 'Edited'} Word document ${displayPath} (${bytes.byteLength} bytes; ${applied.length} change${applied.length === 1 ? '' : 's'}; Pages: ${formatDocxPageSummary(metrics)}; Body: ${formatDocxWordCount(metrics)}).`
  const layoutLine = `Layout: ${formatDocxLayoutSummary(metrics.layout, metrics.images)} | ${formatDocxFillSummary(metrics)}`
  const picLine = metrics.pictures?.length ? formatDocxPicturesLine(metrics.pictures) : ''
  const shrunkLine =
    shrunkCount > 0
      ? `Shrunk ${shrunkCount} large image${shrunkCount === 1 ? '' : 's'} to fit the Word document (original files unchanged).`
      : ''
  return [header, ...applied, layoutLine, picLine, shrunkLine].filter(Boolean).join('\n')
}
