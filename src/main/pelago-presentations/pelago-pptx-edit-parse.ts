// Upfront validator and normalizer for `edit_presentation` changes arrays.
import { OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import type { PptxAddPictureChange } from './pelago-pptx-edit-add-picture'
import type { PptxAddSlideChange } from './pelago-pptx-edit-add-slide'
import type { PptxChartEditChange } from './pelago-pptx-edit-chart'
import {
  parseAddPictureChange,
  parseAddSlideChange,
  parseChartEditChange
} from './pelago-pptx-edit-parse-ext'
import type { PptxPictureChange, PptxPictureFitMode } from './pelago-pptx-edit-pictures'
import type { PptxTableCellChange } from './pelago-pptx-edit-table'

const MAX_EDIT_CHANGES = 200

export type PptxEditChange =
  | { kind: 'replace'; slide?: number; replace: string; with: string; all?: boolean }
  | { kind: 'delete_slide'; delete_slide: number }
  | { kind: 'move_slide'; move_slide: number; to: number }
  | { kind: 'duplicate_slide'; duplicate_slide: number }
  | ({ kind: 'picture' } & PptxPictureChange)
  | PptxAddPictureChange
  | PptxAddSlideChange
  | PptxChartEditChange
  | { kind: 'set_title'; slide: number; set_title: string }
  | { kind: 'bullets'; slide: number; bullets: string[] }
  | { kind: 'notes'; slide: number; notes: string }
  | ({ kind: 'table' } & PptxTableCellChange)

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

function readPositiveInt(value: unknown, field: string, label: string, index: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new OfficeInputError(`Change #${index} (${label}): "${field}" must be a positive integer >= 1.`)
  }
  return value
}

/** Validates and normalizes the `changes` array before touching disk or opening the presentation. */
export function parseEditPresentationChanges(raw: unknown): PptxEditChange[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new OfficeInputError('"changes" must be a non-empty array of edit objects.')
  }
  if (raw.length > MAX_EDIT_CHANGES) {
    throw new OfficeInputError(
      `"changes" has ${raw.length} items; at most ${MAX_EDIT_CHANGES} are allowed per call.`
    )
  }
  return raw.map((item, idx) => {
    const n = idx + 1
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new OfficeInputError(`Change #${n}: must be a JSON object.`)
    }
    const obj = item as Record<string, unknown>
    const opKeys = [
      'replace',
      'delete_slide',
      'move_slide',
      'duplicate_slide',
      'picture',
      'add_picture',
      'add_slide',
      'chart',
      'set_title',
      'bullets',
      'notes',
      'cell'
    ].filter((k) => Object.hasOwn(obj, k))
    if (opKeys.length !== 1) {
      throw new OfficeInputError(
        `Change #${n}: specify exactly one operation ("replace", "add_slide", "delete_slide", "move_slide", "duplicate_slide", "add_picture", "picture", "set_title", "bullets", "notes", "chart", or "table"+"cell").`
      )
    }

    if (Object.hasOwn(obj, 'add_picture')) {
      return parseAddPictureChange(obj, n)
    }
    if (Object.hasOwn(obj, 'add_slide')) {
      return parseAddSlideChange(obj, n)
    }
    if (Object.hasOwn(obj, 'chart')) {
      return parseChartEditChange(obj, n)
    }

    if (Object.hasOwn(obj, 'replace')) {
      assertAllowedKeys(obj, new Set(['slide', 'replace', 'with', 'all']), 'replace', n)
      const slide = obj.slide !== undefined ? readPositiveInt(obj.slide, 'slide', 'replace', n) : undefined
      if (typeof obj.replace !== 'string' || !obj.replace) {
        throw new OfficeInputError(`Change #${n} (replace): "replace" must be a non-empty string.`)
      }
      if (typeof obj.with !== 'string') {
        throw new OfficeInputError(`Change #${n} (replace): "with" must be a string.`)
      }
      if (obj.all !== undefined && typeof obj.all !== 'boolean') {
        throw new OfficeInputError(`Change #${n} (replace): "all" must be true or false.`)
      }
      return {
        kind: 'replace',
        ...(slide !== undefined ? { slide } : {}),
        replace: obj.replace,
        with: obj.with,
        ...(obj.all ? { all: true } : {})
      }
    }

    if (Object.hasOwn(obj, 'delete_slide')) {
      assertAllowedKeys(obj, new Set(['delete_slide']), 'delete_slide', n)
      return { kind: 'delete_slide', delete_slide: readPositiveInt(obj.delete_slide, 'delete_slide', 'delete_slide', n) }
    }

    if (Object.hasOwn(obj, 'move_slide')) {
      assertAllowedKeys(obj, new Set(['move_slide', 'to']), 'move_slide', n)
      return {
        kind: 'move_slide',
        move_slide: readPositiveInt(obj.move_slide, 'move_slide', 'move_slide', n),
        to: readPositiveInt(obj.to, 'to', 'move_slide', n)
      }
    }

    if (Object.hasOwn(obj, 'duplicate_slide')) {
      assertAllowedKeys(obj, new Set(['duplicate_slide']), 'duplicate_slide', n)
      return {
        kind: 'duplicate_slide',
        duplicate_slide: readPositiveInt(obj.duplicate_slide, 'duplicate_slide', 'duplicate_slide', n)
      }
    }

    if (Object.hasOwn(obj, 'picture')) {
      assertAllowedKeys(obj, new Set(['slide', 'picture', 'replace_with', 'fit', 'delete']), 'picture', n)
      const slide = readPositiveInt(obj.slide, 'slide', 'picture', n)
      if (typeof obj.picture !== 'number' && typeof obj.picture !== 'string') {
        throw new OfficeInputError(
          `Change #${n} (picture): "picture" must be a 1-based number or a name/alt-text string.`
        )
      }
      if (typeof obj.picture === 'number' && (!Number.isInteger(obj.picture) || obj.picture < 1)) {
        throw new OfficeInputError(`Change #${n} (picture): "picture" number must be an integer >= 1.`)
      }
      if (obj.delete !== undefined && typeof obj.delete !== 'boolean') {
        throw new OfficeInputError(`Change #${n} (picture): "delete" must be true or false.`)
      }
      const isDelete = obj.delete === true
      const hasReplace = obj.replace_with !== undefined
      if (isDelete && (hasReplace || obj.fit !== undefined)) {
        throw new OfficeInputError(`Change #${n} (picture): "delete": true cannot be combined with replace_with or fit.`)
      }
      if (!isDelete && !hasReplace) {
        throw new OfficeInputError(`Change #${n} (picture): specify either "replace_with" or "delete": true.`)
      }
      if (hasReplace && (typeof obj.replace_with !== 'string' || !obj.replace_with.trim())) {
        throw new OfficeInputError(`Change #${n} (picture): "replace_with" must be a non-empty local image path.`)
      }
      let fit: PptxPictureFitMode | undefined
      if (obj.fit !== undefined) {
        if (obj.fit !== 'crop' && obj.fit !== 'contain') {
          throw new OfficeInputError(`Change #${n} (picture): "fit" must be "crop" or "contain".`)
        }
        fit = obj.fit
      }
      return {
        kind: 'picture',
        slide,
        picture: obj.picture,
        ...(hasReplace ? { replace_with: (obj.replace_with as string).trim() } : {}),
        ...(fit ? { fit } : {}),
        ...(isDelete ? { delete: true } : {})
      }
    }

    if (Object.hasOwn(obj, 'set_title')) {
      assertAllowedKeys(obj, new Set(['slide', 'set_title']), 'set_title', n)
      const slide = readPositiveInt(obj.slide, 'slide', 'set_title', n)
      if (typeof obj.set_title !== 'string') {
        throw new OfficeInputError(`Change #${n} (set_title): "set_title" must be a string.`)
      }
      return { kind: 'set_title', slide, set_title: obj.set_title }
    }

    if (Object.hasOwn(obj, 'bullets')) {
      assertAllowedKeys(obj, new Set(['slide', 'bullets']), 'bullets', n)
      const slide = readPositiveInt(obj.slide, 'slide', 'bullets', n)
      if (!Array.isArray(obj.bullets) || !obj.bullets.every((b) => typeof b === 'string')) {
        throw new OfficeInputError(`Change #${n} (bullets): "bullets" must be an array of strings.`)
      }
      return { kind: 'bullets', slide, bullets: obj.bullets }
    }

    if (Object.hasOwn(obj, 'notes')) {
      assertAllowedKeys(obj, new Set(['slide', 'notes']), 'notes', n)
      const slide = readPositiveInt(obj.slide, 'slide', 'notes', n)
      if (typeof obj.notes !== 'string') {
        throw new OfficeInputError(`Change #${n} (notes): "notes" must be a string.`)
      }
      return { kind: 'notes', slide, notes: obj.notes }
    }

    assertAllowedKeys(obj, new Set(['slide', 'table', 'cell', 'value']), 'table', n)
    const slide = readPositiveInt(obj.slide, 'slide', 'table', n)
    const table = obj.table !== undefined ? readPositiveInt(obj.table, 'table', 'table', n) : undefined
    if (typeof obj.cell !== 'string' || !obj.cell.trim()) {
      throw new OfficeInputError(`Change #${n} (table): "cell" must be an A1 cell address such as "B2".`)
    }
    let value: string
    if (typeof obj.value === 'string') {
      value = obj.value
    } else if (typeof obj.value === 'number' && Number.isFinite(obj.value)) {
      value = String(obj.value)
    } else {
      throw new OfficeInputError(`Change #${n} (table): "value" must be a string or finite number.`)
    }
    return {
      kind: 'table',
      slide,
      ...(table !== undefined ? { table } : {}),
      cell: obj.cell.trim(),
      value
    }
  })
}

/** Collects every external local image path referenced by `picture.replace_with` or `add_picture`. */
export function collectEditPresentationImagePaths(changes: readonly PptxEditChange[]): string[] {
  const urls: string[] = []
  for (const ch of changes) {
    if (ch.kind === 'picture' && ch.replace_with) {
      urls.push(ch.replace_with)
    } else if (ch.kind === 'add_picture') {
      urls.push(ch.add_picture)
    }
  }
  return urls
}
