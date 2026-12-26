import type {
  ComputerVisualRef,
  ComputerVisualRefBounds,
  ComputerVisualRefSource
} from '../../shared/computer/computer-use-runtime-types'
import { RuntimeClientError } from '../computer/runtime-client-error'

export {
  runWindowsWinRtOcrFromPngBuffer,
  type WindowsOcrFallbackRunner
} from './windows-winrt-ocr-fallback'

export const OCR_SPARSE_TREE_THRESHOLD = 3
export const DEFAULT_OCR_MAX_RESULTS = 80
export const VISUAL_REF_PATTERN = /^v[1-9]\d*$/

export type RawVisualOcrRegion = {
  ref?: unknown
  text?: unknown
  bounds?: {
    x?: unknown
    y?: unknown
    width?: unknown
    height?: unknown
  } | null
  confidence?: unknown
  source?: unknown
}

export type NormalizeVisualRefsOptions = {
  maxResults?: number
  defaultSource?: ComputerVisualRefSource
  /** Scale factor converting OCR image pixel coords into window coords (e.g. 1 / screenshotScale). */
  coordinateScale?: number
}

export function isVisualRef(value: unknown): value is string {
  return typeof value === 'string' && VISUAL_REF_PATTERN.test(value.trim())
}

export function normalizeVisualRefId(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  const trimmed = value.trim()
  return VISUAL_REF_PATTERN.test(trimmed) ? trimmed : undefined
}

export function shouldTriggerOcrFallback(input: {
  ocr?: boolean
  elementCount: number
  hasActionableElements?: boolean
  sparseThreshold?: number
}): boolean {
  if (input.ocr === true) {
    return true
  }
  if (input.ocr === false) {
    return false
  }
  const threshold = input.sparseThreshold ?? OCR_SPARSE_TREE_THRESHOLD
  if (input.elementCount <= threshold) {
    return true
  }
  return input.hasActionableElements === false && input.elementCount <= threshold * 2
}

/**
 * Normalizes raw OCR boxes from Windows WinRT (`Windows.Media.Ocr`) or macOS Apple Vision
 * (`VNRecognizeTextRequest`) into a unified top-to-bottom, left-to-right `v1..vN` schema.
 */
export function normalizeVisualRefs(
  rawRegions: readonly RawVisualOcrRegion[] | null | undefined,
  options: NormalizeVisualRefsOptions = {}
): ComputerVisualRef[] {
  if (!Array.isArray(rawRegions) || rawRegions.length === 0) {
    return []
  }
  const maxResults = Math.max(1, Math.floor(options.maxResults ?? DEFAULT_OCR_MAX_RESULTS))
  const scale =
    typeof options.coordinateScale === 'number' &&
    Number.isFinite(options.coordinateScale) &&
    options.coordinateScale > 0
      ? options.coordinateScale
      : 1

  const valid: Omit<ComputerVisualRef, 'ref'>[] = []
  for (const raw of rawRegions) {
    if (!raw || typeof raw !== 'object') {
      continue
    }
    const text = typeof raw.text === 'string' ? raw.text.replace(/\s+/g, ' ').trim() : ''
    if (!text) {
      continue
    }
    const bounds = normalizeBounds(raw.bounds, scale)
    if (!bounds) {
      continue
    }
    const confidence = normalizeConfidence(raw.confidence)
    const source = normalizeSource(raw.source) ?? options.defaultSource
    valid.push({
      text,
      bounds,
      confidence,
      ...(source ? { source } : {})
    })
  }

  // Transitive bucketed reading-order sort matching runtime.ps1 (`[Math]::Floor(y / 10.0)`) so v1..vN never renumber.
  valid.sort((left, right) => {
    const leftBand = Math.floor(left.bounds.y / 10)
    const rightBand = Math.floor(right.bounds.y / 10)
    if (leftBand !== rightBand) {
      return leftBand - rightBand
    }
    if (left.bounds.x !== right.bounds.x) {
      return left.bounds.x - right.bounds.x
    }
    return left.bounds.y - right.bounds.y
  })

  return valid.slice(0, maxResults).map((region, index) => ({
    ref: `v${index + 1}`,
    ...region
  }))
}

export function resolveVisualRefClickPoint(
  visualRefs: readonly ComputerVisualRef[] | null | undefined,
  visualRef: string,
  screenshotScale = 1
): { x: number; y: number; target: ComputerVisualRef } {
  const normalizedRef = normalizeVisualRefId(visualRef)
  if (!normalizedRef) {
    throw new RuntimeClientError(
      'invalid_argument',
      `visualRef must match v1..vN (received '${visualRef}')`
    )
  }
  const target = visualRefs?.find((entry) => entry.ref === normalizedRef)
  if (!target) {
    throw new RuntimeClientError(
      'element_not_found',
      `visual ref ${normalizedRef} is not in the current cached snapshot; run get-app-state with ocr=true and use a fresh v1..vN ref`
    )
  }
  const safeScale =
    typeof screenshotScale === 'number' && Number.isFinite(screenshotScale) && screenshotScale > 0
      ? screenshotScale
      : 1
  return {
    x: Math.round((target.bounds.x + target.bounds.width / 2) / safeScale),
    y: Math.round((target.bounds.y + target.bounds.height / 2) / safeScale),
    target
  }
}

export function formatVisualRefsTreeLines(visualRefs: readonly ComputerVisualRef[]): string[] {
  if (visualRefs.length === 0) {
    return []
  }
  const lines = ['[Visual OCR Targets]']
  for (const item of visualRefs) {
    const safeText = item.text.replaceAll('\n', ' ').replaceAll('\r', ' ').replaceAll('"', '\\"')
    lines.push(
      `  [${item.ref}] "${safeText}" (x=${Math.round(item.bounds.x)}, y=${Math.round(item.bounds.y)}, ${Math.round(item.bounds.width)}x${Math.round(item.bounds.height)})`
    )
  }
  return lines
}

export function appendVisualRefsToTreeText(
  treeText: string,
  visualRefs: readonly ComputerVisualRef[] | null | undefined
): string {
  if (!visualRefs || visualRefs.length === 0) {
    return treeText
  }
  const section = formatVisualRefsTreeLines(visualRefs).join('\n')
  return treeText.length > 0 ? `${treeText}\n\n${section}` : section
}

function normalizeBounds(
  raw: RawVisualOcrRegion['bounds'],
  scale: number
): ComputerVisualRefBounds | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const x = toFiniteNumber(raw.x)
  const y = toFiniteNumber(raw.y)
  const width = toFiniteNumber(raw.width)
  const height = toFiniteNumber(raw.height)
  if (x === null || y === null || width === null || height === null || width <= 0 || height <= 0) {
    return null
  }
  return {
    x: Math.max(0, Math.round(x * scale * 100) / 100),
    y: Math.max(0, Math.round(y * scale * 100) / 100),
    width: Math.max(1, Math.round(width * scale * 100) / 100),
    height: Math.max(1, Math.round(height * scale * 100) / 100)
  }
}

function normalizeConfidence(value: unknown): number {
  const num = toFiniteNumber(value)
  if (num === null) {
    return 1
  }
  return Math.max(0, Math.min(1, Math.round(num * 1000) / 1000))
}

function normalizeSource(value: unknown): ComputerVisualRefSource | undefined {
  if (value === 'winrt-ocr' || value === 'apple-vision' || value === 'fallback') {
    return value
  }
  return undefined
}

function toFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
