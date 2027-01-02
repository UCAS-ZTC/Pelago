// Extracts and filesystem-verifies owner-named absolute paths from chat text (excluding third-party quotes).
import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { toCurrentPelagoPath } from '../../data-places/data-places-in-force'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import {
  isForbiddenOwnerNamedPath,
  type OwnerNamedPathPolicyOptions
} from './owner-named-path-policy'
import {
  clausePunctuationCuts,
  extractSpacedPathPrefixes,
  probePathLstatNoTrailingSlash,
  stripNonRootTrailingSlashes
} from './owner-named-path-spaces'
import { stripThirdPartyQuotedText } from './owner-named-path-strip'

export { stripThirdPartyQuotedText }

export const MAX_RAW_PATH_CANDIDATES = 32
export const MAX_RAW_PATH_CHARS = 512
export const MAX_EXISTENCE_PROBES_PER_CANDIDATE = 32

export type RawPathCandidate = {
  raw: string
  quoted: boolean
}

export type ResolvedOwnerNamedPlace = {
  kind: 'dir' | 'file'
  /** Canonical realpath on disk (never a symlink). */
  path: string
  /** Original lexical path that existed on disk when named (re-checked for TOCTOU symlink swaps). */
  lexicalPath: string
  /** True when the lexical path itself was already a symlink at extraction time. */
  wasSymlink: boolean
  /** False for a file derived only from a parent folder during delegation (never bypasses folder edit approval), and
   *  for any place only the owner's words name, not the task itself: it may be read, not written to. */
  fileEditAllowed?: boolean
}

const URL_RE = /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s"'`<>\r\n]+/g
const QUOTED_PATH_RE =
  /(?:"([^"\r\n\0]{2,512})"|'([^'\r\n\0]{2,512})'|`([^`\r\n\0]{2,512})`|\u201c([^\u201d\r\n\0]{2,512})\u201d|\u300c([^\u300d\r\n\0]{2,512})\u300d)/g
const UNQUOTED_WIN_PATH_RE =
  /(?<![A-Za-z0-9_:/\\])[A-Za-z]:[\\/][^\s"'`<>\r\n|*?()[\]{}\uff08\uff09\u3010\u3011\u300a\u300b\u201c\u201d\u2018\u2019\u300c\u300d\u3001\uff0c\uff1b\uff1a\u3002\uff01\uff1f]+/g
const UNQUOTED_POSIX_PATH_RE =
  /(?<![A-Za-z0-9_.:/\\-])\/[^\s"'`<>\r\n|*?()[\]{}\uff08\uff09\u3010\u3011\u300a\u300b\u201c\u201d\u2018\u2019\u300c\u300d\u3001\uff0c\uff1b\uff1a\u3002\uff01\uff1f]+/g

const LOOKS_ABS_PATH_RE = /^(?:[A-Za-z]:[\\/]|\/(?!\/))/
const TRAILING_CLAUSE_PUNCT_RE = /[,;:!?\u3002\uff0c\uff1b\uff1a\uff01\uff1f\u3001]+$/
/** The full stop of a sentence, not a name made of dots. */
const FULL_STOP_RE = /(?<=[^.\\/])\.$/
const ASCII_CLAUSE_PUNCT_RE = /^[,;:!?]$/

function isGluedCutChar(ch: string): boolean {
  return ch.charCodeAt(0) > 0x7f || ASCII_CLAUSE_PUNCT_RE.test(ch)
}

function maskRanges(source: string, ranges: readonly [number, number][]): string {
  if (ranges.length === 0) {
    return source
  }
  // By the places a match reports, which count a rare sign as two.
  const chars = source.split('')
  for (const [start, end] of ranges) {
    for (let i = start; i < end && i < chars.length; i += 1) {
      chars[i] = ' '
    }
  }
  return chars.join('')
}

/** Extracts absolute Windows/POSIX path candidates from owner-authored text. */
export function extractRawPathCandidates(text: string): RawPathCandidate[] {
  const cleaned = stripThirdPartyQuotedText(text)
  if (!cleaned.trim()) {
    return []
  }
  const out: RawPathCandidate[] = []
  const seen = new Set<string>()
  const add = (written: string, quoted: boolean): void => {
    const raw = toCurrentPelagoPath(written)
    if (out.length >= MAX_RAW_PATH_CANDIDATES || raw.length > MAX_RAW_PATH_CHARS) {
      return
    }
    const key = `${quoted ? 'q' : 'u'}:${raw}`
    if (!seen.has(key)) {
      seen.add(key)
      out.push({ raw, quoted })
    }
  }

  const masked: [number, number][] = []
  for (const m of cleaned.matchAll(QUOTED_PATH_RE)) {
    const inner = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? ''
    if (LOOKS_ABS_PATH_RE.test(inner) && !inner.includes('://')) {
      add(inner, true)
      if (m.index !== undefined) {
        masked.push([m.index, m.index + m[0].length])
      }
    }
  }

  const withoutQuoted = maskRanges(cleaned, masked)
  const urlMasked: [number, number][] = []
  for (const m of withoutQuoted.matchAll(URL_RE)) {
    if (m.index !== undefined) {
      urlMasked.push([m.index, m.index + m[0].length])
    }
  }
  const withoutUrls = maskRanges(withoutQuoted, urlMasked)

  const winMasked: [number, number][] = []
  for (const m of withoutUrls.matchAll(UNQUOTED_WIN_PATH_RE)) {
    if (m.index !== undefined) {
      for (const spaced of extractSpacedPathPrefixes(withoutUrls, m.index)) {
        add(spaced, false)
      }
      winMasked.push([m.index, m.index + m[0].length])
    }
    add(m[0], false)
  }

  const withoutWin = maskRanges(withoutUrls, winMasked)
  for (const m of withoutWin.matchAll(UNQUOTED_POSIX_PATH_RE)) {
    if (!m[0].startsWith('//') && m[0].length >= 2) {
      if (m.index !== undefined) {
        for (const spaced of extractSpacedPathPrefixes(withoutWin, m.index)) {
          add(spaced, false)
        }
      }
      add(m[0], false)
    }
  }
  return out
}

const probePathLstat = probePathLstatNoTrailingSlash

function splitPathKeepingRoot(raw: string): { root: string; sep: string; segments: string[] } | null {
  if (/^[A-Za-z]:[\\/]/.test(raw)) {
    const sep = raw[2] === '\\' ? '\\' : '/'
    const root = `${raw.slice(0, 2)}${sep}`
    const rest = raw.slice(3).replace(/[\\/]+$/, '')
    const segments = rest ? rest.split(/[\\/]+/).filter(Boolean) : []
    return { root, sep, segments }
  }
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    const rest = raw.slice(1).replace(/\/+$/, '')
    const segments = rest ? rest.split(/\/+/).filter(Boolean) : []
    return { root: '/', sep: '/', segments }
  }
  return null
}

/** Finds the longest existing filesystem path for an unquoted candidate with glued CJK/punctuation. */
async function findExistingLexicalPath(candidate: RawPathCandidate): Promise<string | null> {
  if (candidate.quoted) {
    const clean = stripNonRootTrailingSlashes(candidate.raw)
    const info = await probePathLstat(clean)
    return info ? clean : null
  }
  const trimmed = stripNonRootTrailingSlashes(
    candidate.raw.replace(TRAILING_CLAUSE_PUNCT_RE, '').replace(FULL_STOP_RE, '')
  )
  if (!trimmed) {
    return null
  }
  let probes = 0
  const tryProbe = async (p: string): Promise<boolean> => {
    if (probes >= MAX_EXISTENCE_PROBES_PER_CANDIDATE) {
      return false
    }
    probes += 1
    return (await probePathLstat(p)) !== null
  }

  if (await tryProbe(trimmed)) {
    return trimmed
  }
  const split = splitPathKeepingRoot(trimmed)
  if (!split || split.segments.length === 0) {
    return null
  }
  let prefix = split.root
  let missingSeg: string | null = null
  for (let i = 0; i < split.segments.length; i += 1) {
    const seg = split.segments[i]!
    const next = prefix === split.root ? `${split.root}${seg}` : `${prefix}${split.sep}${seg}`
    if (await tryProbe(next)) {
      prefix = next
      continue
    }
    missingSeg = seg
    break
  }
  if (!missingSeg) {
    return null
  }
  // Try clause-punctuation boundaries first so long glued Chinese sentences resolve in 1 probe.
  for (const piece of clausePunctuationCuts(missingSeg)) {
    const cleanPiece = piece.replace(TRAILING_CLAUSE_PUNCT_RE, '')
    if (!cleanPiece) {
      continue
    }
    const attempt = prefix === split.root ? `${split.root}${cleanPiece}` : `${prefix}${split.sep}${cleanPiece}`
    if (await tryProbe(attempt)) {
      return attempt
    }
  }
  // Only backtrack inside the first missing segment at non-ASCII or clause-punctuation boundaries
  // so `D:\a\b这个项目` resolves to `D:\a\b`, while `D:\a\missing` never widens to parent `D:\a`.
  for (let cut = missingSeg.length - 1; cut >= 1 && probes < MAX_EXISTENCE_PROBES_PER_CANDIDATE; cut -= 1) {
    const removedHead = missingSeg[cut]!
    if (!isGluedCutChar(removedHead)) {
      continue
    }
    const piece = missingSeg.slice(0, cut).replace(TRAILING_CLAUSE_PUNCT_RE, '')
    if (!piece) {
      continue
    }
    const attempt = prefix === split.root ? `${split.root}${piece}` : `${prefix}${split.sep}${piece}`
    if (await tryProbe(attempt)) {
      return attempt
    }
  }
  return null
}

/** Verifies existence, symlink realpath, and policy restrictions for one candidate path. */
export async function resolveOwnerNamedPlace(
  candidate: RawPathCandidate,
  options: OwnerNamedPathPolicyOptions = {}
): Promise<ResolvedOwnerNamedPlace | null> {
  if (!candidate.raw || candidate.raw.length > MAX_RAW_PATH_CHARS) {
    return null
  }
  const lexical = await findExistingLexicalPath(candidate)
  if (!lexical) {
    return null
  }
  if (isForbiddenOwnerNamedPath(lexical, options)) {
    return null
  }
  const lstatInfo = await probePathLstat(lexical)
  if (!lstatInfo) {
    return null
  }
  const wasSymlink = lstatInfo.isSymbolicLink()
  let realPath: string
  try {
    realPath = resolve(await realpathAcrossWslDriveMount(windowsFsPath(lexical)))
  } catch {
    return null
  }
  if (isForbiddenOwnerNamedPath(realPath, options)) {
    return null
  }
  try {
    const targetStat = await stat(windowsFsPath(realPath))
    if (targetStat.isDirectory()) {
      return { kind: 'dir', path: realPath, lexicalPath: lexical, wasSymlink }
    }
    if (targetStat.isFile()) {
      return { kind: 'file', path: realPath, lexicalPath: lexical, wasSymlink }
    }
  } catch {
    return null
  }
  return null
}

/** Re-verifies a cached or persisted place against TOCTOU symlink swaps and policy rules. */
export async function reverifyOwnerNamedPlace(
  place: Pick<ResolvedOwnerNamedPlace, 'kind' | 'path'> & {
    lexicalPath?: string
    wasSymlink?: boolean
  },
  options: OwnerNamedPathPolicyOptions = {}
): Promise<boolean> {
  if (isForbiddenOwnerNamedPath(place.path, options)) {
    return false
  }
  const canonicalInfo = await probePathLstat(place.path)
  if (!canonicalInfo || canonicalInfo.isSymbolicLink()) {
    return false
  }
  if (place.kind === 'dir' ? !canonicalInfo.isDirectory() : !canonicalInfo.isFile()) {
    return false
  }
  try {
    const liveReal = resolve(await realpathAcrossWslDriveMount(windowsFsPath(place.path)))
    const same =
      (options.platform ?? process.platform) === 'win32'
        ? liveReal.toLowerCase() === resolve(place.path).toLowerCase()
        : liveReal === resolve(place.path)
    if (!same || isForbiddenOwnerNamedPath(liveReal, options)) {
      return false
    }
  } catch {
    return false
  }
  if (place.lexicalPath && place.lexicalPath !== place.path) {
    if (isForbiddenOwnerNamedPath(place.lexicalPath, options)) {
      return false
    }
    const lexInfo = await probePathLstat(place.lexicalPath)
    if (!lexInfo) {
      return false
    }
    if (!place.wasSymlink && lexInfo.isSymbolicLink()) {
      return false
    }
    try {
      const lexReal = resolve(await realpathAcrossWslDriveMount(windowsFsPath(place.lexicalPath)))
      const same =
        (options.platform ?? process.platform) === 'win32'
          ? lexReal.toLowerCase() === resolve(place.path).toLowerCase()
          : lexReal === resolve(place.path)
      if (!same) {
        return false
      }
    } catch {
      return false
    }
  }
  return true
}
