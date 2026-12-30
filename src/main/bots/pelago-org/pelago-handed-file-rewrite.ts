// Span splicing and restart/retry source-path rewriter for handed-over work.
import type { PelagoDelegationSharedFile } from '../../../shared/ztc-bots/pelago-delegation-contract'

export type HandedFileRefSpanLike = {
  start: number
  end: number
  raw: string
}

/** Splices replacement paths into `text` from back to front so earlier span offsets remain valid. */
export function rewriteTextFileRefs<T extends HandedFileRefSpanLike>(
  text: string,
  spans: readonly T[],
  replacementFor: (span: T) => string | null
): string {
  if (!text || spans.length === 0) { return text }
  let out = text
  for (let i = spans.length - 1; i >= 0; i -= 1) {
    const span = spans[i]!
    const next = replacementFor(span)
    if (next && next !== span.raw) {
      out = out.slice(0, span.start) + next + out.slice(span.end)
    }
  }
  return out
}

function normalizeLookupKey(raw: string): string {
  const slashed = raw.trim().replaceAll('\\', '/').replace(/\/+/g, '/')
  return /^[A-Za-z]:\//.test(slashed) ? slashed.toLowerCase() : slashed
}

function isMaskedRange(mask: Uint8Array, s: number, e: number): boolean {
  for (let i = s; i < e; i += 1) { if (mask[i]) { return true } }
  return false
}

function markRange(mask: Uint8Array, s: number, e: number): void {
  for (let i = Math.max(0, s); i < Math.min(mask.length, e); i += 1) { mask[i] = 1 }
}

/** Synchronous path rewriter using persisted `sharedFiles[].sourcePath` (for retry/restart prompt rendering). */
export function rewriteTextFromStagedSharedFiles(
  text: string,
  files: readonly PelagoDelegationSharedFile[] | undefined,
  issuerHome?: string | null
): string {
  if (!text || !files || files.length === 0) { return text }
  const map = new Map<string, string>()
  const normHome = issuerHome ? normalizeLookupKey(issuerHome).replace(/\/$/, '') : null
  for (const f of files) {
    if (!f.sourcePath) { continue }
    const absKey = normalizeLookupKey(f.sourcePath)
    map.set(absKey, f.path)
    if (normHome && absKey.startsWith(`${normHome}/`)) {
      map.set(absKey.slice(normHome.length + 1), f.path)
    }
  }
  if (map.size === 0) { return text }
  const lookupVariants: { key: string; staged: string }[] = []
  for (const [k, staged] of map.entries()) {
    lookupVariants.push({ key: k, staged })
  }
  lookupVariants.sort((a, b) => b.key.length - a.key.length)
  const normText = text.replaceAll('\\', '/')
  const lowerNormText = normText.toLowerCase()
  const replacements: { start: number; end: number; staged: string }[] = []
  const used = new Uint8Array(text.length)
  for (const { key, staged } of lookupVariants) {
    const isWin = /^[a-z]:\//.test(key)
    const haystack = isWin ? lowerNormText : normText
    let from = 0
    while (from <= haystack.length - key.length) {
      const idx = haystack.indexOf(key, from)
      if (idx === -1) { break }
      const end = idx + key.length
      const before = idx > 0 ? text[idx - 1]! : ''
      const after = end < text.length ? text[end]! : ''
      const leftOk = !before || !/[A-Za-z0-9_\\/]/.test(before)
      const afterNext = end + 1 < text.length ? text[end + 1]! : ''
      const rightOk =
        !after ||
        (!/[A-Za-z0-9_\\/]/.test(after) && !(after === '.' && /[A-Za-z0-9_-]/.test(afterNext)))
      if (leftOk && rightOk && !isMaskedRange(used, idx, end)) {
        replacements.push({ start: idx, end, staged })
        markRange(used, idx, end)
      }
      from = end
    }
  }
  replacements.sort((a, b) => b.start - a.start)
  let out = text
  for (const r of replacements) {
    out = out.slice(0, r.start) + r.staged + out.slice(r.end)
  }
  return out
}
