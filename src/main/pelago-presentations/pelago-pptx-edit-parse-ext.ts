// Validators for extended `edit_presentation` operations: `add_picture`, `add_slide`, and `chart`.
import { OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import type { PptxAddPictureChange, PptxAddPicturePlace } from './pelago-pptx-edit-add-picture'
import type { PptxAddSlideChange } from './pelago-pptx-edit-add-slide'
import type { PptxChartEditChange } from './pelago-pptx-edit-chart'

const VALID_PLACES = new Set<PptxAddPicturePlace>(['right', 'left', 'bottom', 'full', 'center'])

function assertKeys(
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

function readPosInt(value: unknown, field: string, label: string, index: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new OfficeInputError(`Change #${index} (${label}): "${field}" must be a positive integer >= 1.`)
  }
  return value
}

export function parseAddPictureChange(obj: Record<string, unknown>, n: number): PptxAddPictureChange {
  assertKeys(obj, new Set(['slide', 'add_picture', 'place', 'alt']), 'add_picture', n)
  const slide = readPosInt(obj.slide, 'slide', 'add_picture', n)
  if (typeof obj.add_picture !== 'string' || !obj.add_picture.trim()) {
    throw new OfficeInputError(`Change #${n} (add_picture): "add_picture" must be a non-empty local image path.`)
  }
  let place: PptxAddPicturePlace | undefined
  if (obj.place !== undefined) {
    if (typeof obj.place !== 'string' || !VALID_PLACES.has(obj.place as PptxAddPicturePlace)) {
      throw new OfficeInputError(
        `Change #${n} (add_picture): "place" must be one of "right", "left", "bottom", "full", or "center".`
      )
    }
    place = obj.place as PptxAddPicturePlace
  }
  if (obj.alt !== undefined && typeof obj.alt !== 'string') {
    throw new OfficeInputError(`Change #${n} (add_picture): "alt" must be a string.`)
  }
  return {
    kind: 'add_picture',
    slide,
    add_picture: obj.add_picture.trim(),
    ...(place ? { place } : {}),
    ...(typeof obj.alt === 'string' && obj.alt.trim() ? { alt: obj.alt.trim() } : {})
  }
}

export function parseAddSlideChange(obj: Record<string, unknown>, n: number): PptxAddSlideChange {
  assertKeys(obj, new Set(['add_slide']), 'add_slide', n)
  const spec = obj.add_slide
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
    throw new OfficeInputError(`Change #${n} (add_slide): "add_slide" must be a JSON object.`)
  }
  const s = spec as Record<string, unknown>
  assertKeys(s, new Set(['after', 'title', 'bullets', 'notes', 'layout']), 'add_slide', n)
  let after: number | 'end'
  if (s.after === 'end') {
    after = 'end'
  } else if (typeof s.after === 'number' && Number.isInteger(s.after) && s.after >= 0) {
    after = s.after
  } else {
    throw new OfficeInputError(
      `Change #${n} (add_slide): "after" must be "end" or an integer >= 0 (slide number to insert after).`
    )
  }
  if (typeof s.title !== 'string') {
    throw new OfficeInputError(`Change #${n} (add_slide): "title" must be a string.`)
  }
  let bullets: string[] | undefined
  if (s.bullets !== undefined) {
    if (!Array.isArray(s.bullets) || !s.bullets.every((b) => typeof b === 'string')) {
      throw new OfficeInputError(`Change #${n} (add_slide): "bullets" must be an array of strings.`)
    }
    bullets = s.bullets
  }
  if (s.notes !== undefined && typeof s.notes !== 'string') {
    throw new OfficeInputError(`Change #${n} (add_slide): "notes" must be a string.`)
  }
  if (s.layout !== undefined && (typeof s.layout !== 'string' || !s.layout.trim())) {
    throw new OfficeInputError(`Change #${n} (add_slide): "layout" must be a non-empty layout name string.`)
  }
  return {
    kind: 'add_slide',
    add_slide: {
      after,
      title: s.title,
      ...(bullets ? { bullets } : {}),
      ...(typeof s.notes === 'string' ? { notes: s.notes } : {}),
      ...(typeof s.layout === 'string' ? { layout: s.layout.trim() } : {})
    }
  }
}

export function parseChartEditChange(obj: Record<string, unknown>, n: number): PptxChartEditChange {
  assertKeys(obj, new Set(['slide', 'chart', 'set', 'categories', 'series']), 'chart', n)
  const slide = readPosInt(obj.slide, 'slide', 'chart', n)
  const chart = readPosInt(obj.chart, 'chart', 'chart', n)
  const hasSet = Object.hasOwn(obj, 'set')
  const hasFull = Object.hasOwn(obj, 'categories') || Object.hasOwn(obj, 'series')
  if (hasSet && hasFull) {
    throw new OfficeInputError(
      `Change #${n} (chart): use either "set" (partial edits) or "categories"+"series" (full replacement), not both.`
    )
  }
  if (!hasSet && !hasFull) {
    throw new OfficeInputError(
      `Change #${n} (chart): specify either "set" or both "categories" and "series".`
    )
  }
  if (hasSet) {
    const rawSet = obj.set
    if (!rawSet || typeof rawSet !== 'object' || Array.isArray(rawSet)) {
      throw new OfficeInputError(
        `Change #${n} (chart): "set" must map series name/number to { category: number }.`
      )
    }
    const entries = Object.entries(rawSet as Record<string, unknown>)
    if (entries.length === 0) {
      throw new OfficeInputError(`Change #${n} (chart): "set" cannot be empty.`)
    }
    const normalized: Record<string, Record<string, number>> = {}
    for (const [serKey, catObj] of entries) {
      if (!catObj || typeof catObj !== 'object' || Array.isArray(catObj)) {
        throw new OfficeInputError(
          `Change #${n} (chart): set["${serKey}"] must be an object mapping category labels/numbers to numbers.`
        )
      }
      const catEntries = Object.entries(catObj as Record<string, unknown>)
      if (catEntries.length === 0) {
        throw new OfficeInputError(`Change #${n} (chart): set["${serKey}"] cannot be empty.`)
      }
      const map: Record<string, number> = {}
      for (const [catKey, val] of catEntries) {
        if (typeof val !== 'number' || !Number.isFinite(val)) {
          throw new OfficeInputError(
            `Change #${n} (chart): value for "${serKey}"["${catKey}"] must be a finite number.`
          )
        }
        map[catKey] = val
      }
      normalized[serKey] = map
    }
    return { kind: 'chart', slide, chart, set: normalized }
  }

  if (!Array.isArray(obj.categories) || obj.categories.length === 0 || !obj.categories.every((c) => typeof c === 'string')) {
    throw new OfficeInputError(`Change #${n} (chart): "categories" must be a non-empty array of strings.`)
  }
  if (!Array.isArray(obj.series) || obj.series.length === 0) {
    throw new OfficeInputError(`Change #${n} (chart): "series" must be a non-empty array of { name, values }.`)
  }
  const categories = obj.categories as string[]
  const series = obj.series.map((raw, sIdx) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new OfficeInputError(`Change #${n} (chart): series[${sIdx}] must be an object { name, values }.`)
    }
    const s = raw as Record<string, unknown>
    assertKeys(s, new Set(['name', 'values']), 'chart.series', n)
    if (typeof s.name !== 'string' || !s.name.trim()) {
      throw new OfficeInputError(`Change #${n} (chart): series[${sIdx}].name must be a non-empty string.`)
    }
    if (
      !Array.isArray(s.values) ||
      s.values.length !== categories.length ||
      !s.values.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      throw new OfficeInputError(
        `Change #${n} (chart): series[${sIdx}].values must be ${categories.length} finite number(s) matching categories.`
      )
    }
    return { name: s.name.trim(), values: s.values as number[] }
  })
  return { kind: 'chart', slide, chart, categories, series }
}
