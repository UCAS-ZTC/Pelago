// Contrast, CJK-aware text overflow math & safe SVG/media validation helpers for Layer 2 preflight linter.
import type {
  PelagoPresentationLintIssue,
  PelagoPresentationMediaSpec,
  PelagoPresentationSlideSpec
} from '../../shared/pelago-presentations/pelago-presentation-types'

const CJK_OR_WIDE_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/
const UNSAFE_SVG_TAG_RE = /<(?:script|foreignObject|iframe|object|embed)\b/i
const UNSAFE_SVG_DTD_RE = /<!(?:DOCTYPE|ENTITY)\b/i
const UNSAFE_SVG_EVENT_RE = /\son[a-z]+\s*=/i
const UNSAFE_SVG_URI_RE = /(?:href|src)\s*=\s*["']\s*(?:https?:|file:|javascript:|data:text\/html)/i
const UNSAFE_SVG_CSS_RE = /@import\b|url\(\s*["']?\s*(?:https?:|file:|javascript:)/i
const UNSAFE_MEDIA_PATH_RE = /(?:^|[\\/])\.\.(?:$|[\\/])|\p{Cc}|^[A-Za-z]:[\\/]/u
const ALLOWED_MEDIA_EXT_RE = /\.(?:png|svg)$/i

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, '')
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16)
  ]
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

/** Computes WCAG 2.1 contrast ratio between two 6-digit hex colors (1..21). */
export function computeContrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA)
  const l2 = relativeLuminance(hexB)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function visualCharUnits(text: string): number {
  let units = 0
  for (const ch of text) {
    units += CJK_OR_WIDE_RE.test(ch) ? 1 : 0.54
  }
  return units
}

export function estimateLinesInBox(text: string, widthIn: number, fontPt: number): number {
  const usablePt = Math.max(24, widthIn * 72 - 16)
  const capacityUnits = Math.max(4, usablePt / Math.max(8, fontPt))
  let total = 0
  for (const line of text.split(/\r?\n/)) {
    total += Math.max(1, Math.ceil(visualCharUnits(line) / capacityUnits))
  }
  return total
}

export function estimateOverflowRatio(
  lines: readonly string[],
  boxWIn: number,
  boxHIn: number,
  fontPt: number,
  lineHeightFactor = 1.32
): number {
  if (lines.length === 0) {
    return 0
  }
  const usableH = Math.max(12, boxHIn * 72 - 12)
  let totalLines = 0
  for (const entry of lines) {
    totalLines += estimateLinesInBox(entry, boxWIn, fontPt)
  }
  const neededPt = totalLines * fontPt * lineHeightFactor + Math.max(0, lines.length - 1) * 5
  return neededPt / usableH
}

export function countSlideWords(slide: PelagoPresentationSlideSpec): number {
  const parts: string[] = [slide.title]
  if (slide.subtitle) {
    parts.push(slide.subtitle)
  }
  for (const b of slide.bullets ?? []) {
    parts.push(b)
  }
  for (const b of slide.leftColumn?.bullets ?? []) {
    parts.push(b)
  }
  for (const b of slide.rightColumn?.bullets ?? []) {
    parts.push(b)
  }
  for (const k of slide.kpis ?? []) {
    parts.push(k.label, k.value, k.delta ?? '', k.detail ?? '')
  }
  for (const t of slide.timeline ?? []) {
    parts.push(t.date, t.title, t.detail ?? '')
  }
  if (slide.quote) {
    parts.push(slide.quote.text, slide.quote.attribution)
  }
  const combined = parts.join(' ').trim()
  if (!combined) {
    return 0
  }
  const latinWords = combined
    .replace(/[\u2e80-\u9fff\uf900-\ufaff]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length
  const cjkChars = (combined.match(/[\u2e80-\u9fff\uf900-\ufaff]/g) ?? []).length
  return latinWords + Math.ceil(cjkChars / 2)
}

/** Validates embedded SVG or local image media inputs against XXE, XSS, external fetches, and path traversal. */
export function validateSafePresentationMedia(
  media: PelagoPresentationMediaSpec,
  slideId: string,
  issues: PelagoPresentationLintIssue[]
): void {
  if (media.kind === 'svg') {
    if (!media.svg && !media.path) {
      issues.push({
        severity: 'error',
        code: 'media_missing_source',
        message: `Slide "${slideId}" SVG media must specify inline "svg" or a safe workspace "path".`,
        slideId,
        field: 'media'
      })
      return
    }
    if (media.svg) {
      const s = media.svg
      if (
        !/^\s*(?:<\?xml[^>]*>\s*)?<svg\b/i.test(s) ||
        UNSAFE_SVG_DTD_RE.test(s) ||
        UNSAFE_SVG_TAG_RE.test(s) ||
        UNSAFE_SVG_EVENT_RE.test(s) ||
        UNSAFE_SVG_URI_RE.test(s) ||
        UNSAFE_SVG_CSS_RE.test(s)
      ) {
        issues.push({
          severity: 'error',
          code: 'unsafe_svg',
          message: `Slide "${slideId}" contains unsafe SVG (DOCTYPE/ENTITY, script, event handler, or external URI).`,
          slideId,
          field: 'media'
        })
      }
    }
  }
  if (media.path) {
    if (
      UNSAFE_MEDIA_PATH_RE.test(media.path) ||
      media.path.startsWith('/') ||
      media.path.startsWith('\\')
    ) {
      issues.push({
        severity: 'error',
        code: 'unsafe_media_path',
        message: `Slide "${slideId}" media path "${media.path}" contains forbidden traversal or absolute escape.`,
        slideId,
        field: 'media'
      })
    } else if (!ALLOWED_MEDIA_EXT_RE.test(media.path)) {
      issues.push({
        severity: 'error',
        code: 'unsupported_media_ext',
        message: `Slide "${slideId}" media path "${media.path}" must be a .png or .svg file.`,
        slideId,
        field: 'media'
      })
    }
  }
}
