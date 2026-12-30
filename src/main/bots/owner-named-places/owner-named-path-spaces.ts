// Helper for extracting unquoted paths with spaces and clause-punctuation cuts without parent widening.
import { lstat } from 'node:fs/promises'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'

const CLAUSE_BREAK_RE = /[\r\n"'`<>\u201c\u201d\u2018\u2019\u300c\u300d\uff08\uff09\u3010\u3011\u300a\u300b,;:!?\u3002\uff0c\uff1b\uff1a\uff01\uff1f\u3001]/
const CLAUSE_PUNCT_IN_SEG_RE = /[,;:!?\u3002\uff0c\uff1b\uff1a\uff01\uff1f\u3001]/g
const MAX_SPACE_WORDS = 8
const MAX_SPAN_CHARS = 240

/** Strips trailing slashes (except root `/` or `X:\`) so POSIX `lstat` never follows a symlinked dir. */
export function stripNonRootTrailingSlashes(raw: string): string {
  if (raw === '/' || /^[A-Za-z]:[\\/]$/.test(raw)) {
    return raw
  }
  return raw.replace(/[\\/]+$/, '')
}

export async function probePathLstatNoTrailingSlash(candidatePath: string) {
  const clean = stripNonRootTrailingSlashes(candidatePath)
  if (!clean) {
    return null
  }
  try {
    return await lstat(windowsFsPath(clean))
  } catch (error) {
    if (isENOENT(error)) {
      return null
    }
    return null
  }
}

/** Collects clause-punctuation prefix cuts inside a missing path segment (ordered longest-first). */
export function clausePunctuationCuts(segment: string): string[] {
  const cuts: string[] = []
  for (const m of segment.matchAll(CLAUSE_PUNCT_IN_SEG_RE)) {
    if (m.index !== undefined && m.index > 0) {
      cuts.push(segment.slice(0, m.index))
    }
  }
  return cuts.toReversed()
}

/**
 * Extracts bounded multi-word space-containing candidates starting at an unquoted root match
 * (e.g. `D:\owner desk\2026 quotes\valentine budget.xlsx` before clause punctuation).
 * Ordered longest-first so full existing spaced paths win before shorter prefixes.
 */
export function extractSpacedPathPrefixes(source: string, matchStart: number): string[] {
  const slice = source.slice(matchStart, matchStart + MAX_SPAN_CHARS)
  const breakIdx = slice.search(CLAUSE_BREAK_RE)
  const span = (breakIdx === -1 ? slice : slice.slice(0, breakIdx)).trimEnd()
  if (!span.includes(' ')) {
    return []
  }
  const words = span.split(/[ \t]+/).filter(Boolean)
  if (words.length < 2) {
    return []
  }
  const limit = Math.min(words.length, MAX_SPACE_WORDS)
  const out: string[] = []
  for (let count = limit; count >= 2; count -= 1) {
    // Never cut right before a word that starts with `/` or `\` (path continuation).
    if (count < words.length && /^[\\/]/.test(words[count]!)) {
      continue
    }
    out.push(words.slice(0, count).join(' '))
  }
  return out
}
