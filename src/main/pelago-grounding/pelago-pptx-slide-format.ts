// Formatting helpers for per-slide PPTX picture, table dimension, and speaker notes summaries.
import type { PptxPictureSummary, PptxTableSummary } from './pelago-pptx-slide-scan'

function clipLabel(raw: string): string {
  return raw.length > 36 ? `${raw.slice(0, 35)}\u2026` : raw
}

function formatPicTag(pic: PptxPictureSummary): string {
  const size = pic.widthCm !== null && pic.heightCm !== null ? ` (${pic.widthCm} x ${pic.heightCm} cm)` : ''
  const name = clipLabel(pic.name)
  const alt = clipLabel(pic.alt)
  const named =
    name && alt && name.toLowerCase() !== alt.toLowerCase()
      ? ` "${name}" (alt: ${alt})`
      : name || alt
        ? ` "${name || alt}"`
        : pic.targetName
          ? ` "${clipLabel(pic.targetName)}"`
          : ''
  const file =
    pic.targetName &&
    pic.targetName.toLowerCase() !== name.toLowerCase() &&
    pic.targetName.toLowerCase() !== alt.toLowerCase()
      ? ` [${clipLabel(pic.targetName)}]`
      : ''
  return `#${pic.index}${named}${size}${file}`
}

/** Formats concise per-slide picture, table dimension, and speaker-notes metadata for Document Map output. */
export function formatPptxSlideExtras(slide: {
  pictures?: readonly PptxPictureSummary[]
  tables?: readonly PptxTableSummary[]
  hasNotes?: boolean
}): string {
  const parts: string[] = []
  if (slide.pictures && slide.pictures.length > 0) {
    const shown = slide.pictures.slice(0, 6).map(formatPicTag).join(', ')
    const extra = slide.pictures.length > 6 ? ` (+${slide.pictures.length - 6} more)` : ''
    parts.push(`Pictures: ${shown}${extra}`)
  }
  if (slide.tables && slide.tables.length > 0) {
    const shown = slide.tables.slice(0, 6).map((t) => `#${t.index} (${t.rows}x${t.cols})`).join(', ')
    const extra = slide.tables.length > 6 ? ` (+${slide.tables.length - 6} more)` : ''
    parts.push(`Tables: ${shown}${extra}`)
  }
  if (slide.hasNotes !== undefined) {
    parts.push(`Notes: ${slide.hasNotes ? 'yes' : 'no'}`)
  }
  return parts.join(' | ')
}
