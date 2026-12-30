// File-reference span scanner for handed-over work (dispatches, rework, peer handoffs).
import { join } from 'node:path'
export { rewriteTextFileRefs, rewriteTextFromStagedSharedFiles } from './pelago-handed-file-rewrite'

export type HandedFileRefKind = 'absolute' | 'relative_path' | 'bare_filename'

export type HandedFileRefSpan = {
  start: number
  end: number
  raw: string
  kind: HandedFileRefKind
  isOutputHint: boolean
}

export type PathKindProbe = (candidate: string) => Promise<'file' | 'dir' | 'missing'>

const POSSIBLE_FILE_REF_RE = /[\\/]|\.[A-Za-z0-9]/

/** Fast synchronous pre-filter so plain-text dispatches with no slashes or extensions pay zero I/O or async ticks. */
export function mayContainFileReference(texts: readonly (string | null | undefined)[]): boolean {
  return texts.some((t) => typeof t === 'string' && POSSIBLE_FILE_REF_RE.test(t))
}

// ASCII-only regex literals so headless `orcad` bundles stay pure ASCII.
const HARD_STOP_RE =
  /[\r\n`"'\u2018-\u201f\u3001\u3002\u3008-\u3011\u3014-\u3017\uff01\uff08\uff09\uff0c\uff1a\uff1b\uff1f\u2014\u2026<>|;]/
const URL_OR_EMAIL_RE =
  /(?:https?|ftp|file):\/\/[^\s"'`\u3001\u3002\uff0c\uff1b\uff1a\uff01\uff1f\uff08\uff09\u3010\u3011\u300a\u300b\u300c\u300d\u201c\u201d<>()[\]]+|mailto:[^\s"'`<>]+|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gi
const WIN_ABS_START_RE = /(?<![A-Za-z0-9_])[A-Za-z]:[\\/]/g
const POSIX_ABS_START_RE = /(?:^|[\s([{:=\u3001\u3002\uff0c\uff1b\uff1a\uff01\uff1f\uff08\uff09\u3010\u3011\u300a\u300b\u300c\u300d\u201c\u201d\u4e00-\u9fff])(\/(?!\/))/g
const QUOTED_PAIRS: readonly [string, string][] = [
  ['`', '`'],
  ['"', '"'],
  ["'", "'"],
  ['\u201c', '\u201d'],
  ['\u300c', '\u300d'],
  ['\u300e', '\u300f'],
  ['\u300a', '\u300b']
]
const PROTECTED_BARE_RE =
  /^(?:(?:soul|agents|claude|memory|user)\.md|bot\.json|\.env(?:\.[A-Za-z0-9._-]+)?|\.npmrc|\.netrc|id_(?:rsa|ed25519|ecdsa|dsa)|[^\\/]+\.(?:pem|key|p12|pfx|jks|keystore))$/i
const PROTECTED_BARE_SUFFIX_RE =
  /(?:^|[\s\u4e00-\u9fff])((?:soul|agents|claude|memory|user)\.md|bot\.json|\.env(?:\.[A-Za-z0-9._-]+)?|\.npmrc|\.netrc|[A-Za-z0-9._-]+\.(?:pem|key|p12|pfx|jks|keystore))$/i
const FILE_EXT_RE = /\.[A-Za-z0-9]{1,12}$/
const DOTFILE_SEG_RE = /(?:^|[\\/])\.[A-Za-z][A-Za-z0-9._-]*[A-Za-z0-9_-]$/
const EXT_MATCH_RE = /\.[A-Za-z0-9]{1,12}(?=$|\.(?![A-Za-z0-9_-])|[\s,;:!?)}\]>\u3001\u3002\uff0c\uff1b\uff1a\uff01\uff1f\uff08\uff09\u3010\u3011\u300a\u300b\u300c\u300d\u201c\u201d\u4e00-\u9fff])/g
const OUTPUT_HINT_RE =
  /(?:\u4ea4\u4ed8\u6587\u4ef6|\u4ea4\u4ed8\u8def\u5f84|\u4ea4\u4ed8\u7269|\u8f93\u51fa\u6587\u4ef6|\u8f93\u51fa\u8def\u5f84|\u8f93\u51fa\u5230|\u8f93\u51fa\u81f3|\u4fdd\u5b58\u5230|\u4fdd\u5b58\u81f3|\u4fdd\u5b58\u4e3a|\u5199\u5165\u5230|\u5199\u5165|\u751f\u6210\u5230|\u751f\u6210\u81f3|\u751f\u6210\u6587\u4ef6|\u4ea7\u51fa\u6587\u4ef6|\u4ea7\u51fa\u8def\u5f84|\u5bfc\u51fa\u5230|\u5bfc\u51fa\u81f3|\u5b58\u653e\u5230|\u5b58\u5230|\u76ee\u6807\u6587\u4ef6|\u76ee\u6807\u8def\u5f84|\u53e6\u5b58\u4e3a|\u843d\u76d8\u5230|\u843d\u76d8\u81f3|\b(?:deliverables?|output(?:\s+(?:file|path|to))?|save(?:\s+(?:to|as|at|in))?|write(?:\s+(?:to|into|at))?|export(?:\s+(?:to|as))?|generate(?:\s+(?:to|at|file))?|target(?:\s+(?:file|path))?))\s*$/i

function isWinAbs(s: string): boolean { return /^[A-Za-z]:[\\/]/.test(s) }
function isPosixAbs(s: string): boolean { return /^\/(?!\/)[^/]+\/.+/.test(s) }
function isUrlOrEmail(s: string): boolean { return /^(?:https?|ftp|file|mailto):/i.test(s) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) }

function trimTrailingPathPunct(s: string): string {
  let end = s.length
  while (end > 0) {
    const ch = s[end - 1]!
    if (',;:!?'.includes(ch)) { end -= 1; continue }
    if (ch === '.' && !/^[A-Za-z]:[\\/]?$/.test(s.slice(0, end))) {
      end -= 1; continue
    }
    if (ch === ')' || ch === ']' || ch === '}') {
      const open = ch === ')' ? '(' : ch === ']' ? '[' : '{'
      const sub = s.slice(0, end)
      const opens = [...sub].filter((c) => c === open).length
      const closes = [...sub].filter((c) => c === ch).length
      if (closes > opens) { end -= 1; continue }
    }
    break
  }
  return s.slice(0, end)
}

function hasOutputHintBefore(text: string, spanStart: number): boolean {
  const lineStart = text.lastIndexOf('\n', spanStart - 1) + 1
  const rawBefore = text.slice(Math.max(lineStart, spanStart - 64), spanStart)
  const cleaned = rawBefore.replace(/[\s:\uff1a`"'\u201c\u300c\u300e\u300a([{\-\u2192=>]+$/g, '')
  return OUTPUT_HINT_RE.test(cleaned)
}

function buildMask(len: number): Uint8Array { return new Uint8Array(len) }
function isMasked(mask: Uint8Array, s: number, e: number): boolean {
  for (let i = s; i < e; i += 1) { if (mask[i]) { return true } }
  return false
}
function markMask(mask: Uint8Array, s: number, e: number): void {
  for (let i = Math.max(0, s); i < Math.min(mask.length, e); i += 1) { mask[i] = 1 }
}

function sliceToHardStop(text: string, start: number): string {
  let end = start
  while (end < text.length && !HARD_STOP_RE.test(text[end]!)) {
    if (end > start + 2) {
      const rest = text.slice(end)
      if (/^(?:https?|ftp|file):\/\//i.test(rest) || /^[A-Za-z]:[\\/]/.test(rest)) { break }
    }
    end += 1
  }
  return text.slice(start, end)
}

function collectCandidateLengths(slice: string): number[] {
  const lengths = new Set<number>()
  const trimmedFull = trimTrailingPathPunct(slice.trimEnd())
  if (trimmedFull.length > 0) { lengths.add(trimmedFull.length) }
  const firstWs = slice.search(/\s/)
  const firstTok = trimTrailingPathPunct(firstWs === -1 ? slice : slice.slice(0, firstWs))
  if (firstTok.length > 0) { lengths.add(firstTok.length) }
  EXT_MATCH_RE.lastIndex = 0
  for (let m = EXT_MATCH_RE.exec(slice); m; m = EXT_MATCH_RE.exec(slice)) {
    const cand = trimTrailingPathPunct(slice.slice(0, m.index + m[0].length))
    if (cand.length > 0) { lengths.add(cand.length) }
  }
  return [...lengths].sort((a, b) => b - a)
}

async function resolveSliceEnd(
  slice: string,
  resolveForProbe: (cand: string) => string,
  pathKind?: PathKindProbe
): Promise<string> {
  const cands = collectCandidateLengths(slice)
  if (pathKind) {
    let bestDir: string | null = null
    for (const len of cands) {
      const cand = slice.slice(0, len)
      const kind = await pathKind(resolveForProbe(cand))
      if (kind === 'file') { return cand }
      if (kind === 'dir' && bestDir === null) { bestDir = cand }
    }
    if (bestDir !== null) { return bestDir }
  }
  const firstWs = slice.search(/\s/)
  const firstTok = trimTrailingPathPunct(firstWs === -1 ? slice : slice.slice(0, firstWs))
  if (FILE_EXT_RE.test(firstTok) || DOTFILE_SEG_RE.test(firstTok)) { return firstTok }
  // Allow an unquoted nonexistent path whose filename has spaces (e.g. `D:\bots\bot-9\my report.md`) up to the first extension.
  EXT_MATCH_RE.lastIndex = 0
  const firstExt = EXT_MATCH_RE.exec(slice)
  if (firstExt) {
    const upToExt = trimTrailingPathPunct(slice.slice(0, firstExt.index + firstExt[0].length))
    const lastSep = Math.max(upToExt.lastIndexOf('/'), upToExt.lastIndexOf('\\'))
    const basePart = lastSep >= 0 ? upToExt.slice(lastSep + 1) : upToExt
    if (lastSep >= 0 && (basePart.match(/ /g)?.length ?? 0) <= 4 && !/\s{2,}/.test(upToExt)) {
      return upToExt
    }
  }
  return firstTok
}

function classifyQuotedPath(raw: string): HandedFileRefKind | null {
  if (!raw || raw.length > 512 || isUrlOrEmail(raw)) { return null }
  if (isWinAbs(raw) || isPosixAbs(raw)) { return 'absolute' }
  if (/[\\/]/.test(raw) && !/^[\\/]{2}/.test(raw) && (FILE_EXT_RE.test(raw) || DOTFILE_SEG_RE.test(raw))) {
    return 'relative_path'
  }
  if (!/[\\/]/.test(raw) && (FILE_EXT_RE.test(raw) || PROTECTED_BARE_RE.test(raw))) {
    return 'bare_filename'
  }
  return null
}

/** Extracts file-reference spans (absolute, relative, bare filenames in `issuerHome`) from handed-over text. */
export async function extractFileRefSpansFromText(
  text: string,
  options?: {
    issuerHome?: string | null
    pathKind?: PathKindProbe
    issuerHomeFileNames?: readonly string[]
  }
): Promise<HandedFileRefSpan[]> {
  if (!text) { return [] }
  const mask = buildMask(text.length)
  const spans: HandedFileRefSpan[] = []
  const issuerHome = options?.issuerHome ?? null
  const pathKind = options?.pathKind
  const resolveRel = (raw: string) => (issuerHome ? join(issuerHome, raw.replaceAll('\\', '/')) : raw)
  const pushSpan = (start: number, end: number, kind: HandedFileRefKind): void => {
    if (end <= start || isMasked(mask, start, end)) { return }
    spans.push({ start, end, raw: text.slice(start, end), kind, isOutputHint: hasOutputHintBefore(text, start) })
    markMask(mask, start, end)
  }

  // 1. Mask URLs and emails so their path/domain segments are never mistaken for local files.
  URL_OR_EMAIL_RE.lastIndex = 0
  for (let m = URL_OR_EMAIL_RE.exec(text); m; m = URL_OR_EMAIL_RE.exec(text)) {
    markMask(mask, m.index, m.index + m[0].length)
  }

  // 2. Quoted or backticked single paths (keeps surrounding quotes intact during rewrite).
  for (let i = 0; i < text.length; i += 1) {
    if (mask[i]) { continue }
    const pair = QUOTED_PAIRS.find(([open]) => text[i] === open)
    if (!pair) { continue }
    const closeIdx = text.indexOf(pair[1], i + 1)
    if (closeIdx <= i + 1 || text.slice(i + 1, closeIdx).includes('\n')) { continue }
    const inner = text.slice(i + 1, closeIdx)
    const trimmed = inner.trim()
    const kind = classifyQuotedPath(trimmed)
    if (!kind) { continue }
    if (kind === 'bare_filename' && !PROTECTED_BARE_RE.test(trimmed)) {
      const exists = pathKind && issuerHome ? (await pathKind(resolveRel(trimmed))) === 'file' : false
      if (!exists) { continue }
    }
    const leadWs = inner.length - inner.trimStart().length
    pushSpan(i + 1 + leadWs, i + 1 + leadWs + trimmed.length, kind)
    markMask(mask, i, closeIdx + 1)
    i = closeIdx
  }

  // 3. Unquoted Windows absolute paths (`D:\...` or `D:/...`).
  WIN_ABS_START_RE.lastIndex = 0
  for (let m = WIN_ABS_START_RE.exec(text); m; m = WIN_ABS_START_RE.exec(text)) {
    if (mask[m.index]) { continue }
    const slice = sliceToHardStop(text, m.index)
    const raw = await resolveSliceEnd(slice, (c) => c, pathKind)
    if (raw.length > 3) { pushSpan(m.index, m.index + raw.length, 'absolute') }
  }

  // 4. Unquoted POSIX absolute paths (`/dir/file...`, requiring >= 2 segments).
  POSIX_ABS_START_RE.lastIndex = 0
  for (let m = POSIX_ABS_START_RE.exec(text); m; m = POSIX_ABS_START_RE.exec(text)) {
    const slashIdx = m.index + m[0].length - 1
    if (mask[slashIdx]) { continue }
    const slice = sliceToHardStop(text, slashIdx)
    const raw = await resolveSliceEnd(slice, (c) => c.replaceAll('\\', '/'), pathKind)
    if (isPosixAbs(raw.replaceAll('\\', '/'))) { pushSpan(slashIdx, slashIdx + raw.length, 'absolute') }
  }

  // 5. Unquoted relative paths containing `/` or `\` (`received/D-1/a.md`, `./notes.md`, `../bot-2/x.md`).
  const relStartRe = /(?:^|[\s([{:=\u3001\u3002\uff0c\uff1b\uff1a\uff01\uff1f\uff08\uff09\u3010\u3011\u300a\u300b\u300c\u300d\u201c\u201d])((?:\.{1,2}[\\/]|[A-Za-z0-9_\u4e00-\u9fff-]+[\\/]))/g
  for (let m = relStartRe.exec(text); m; m = relStartRe.exec(text)) {
    const start = m.index + m[0].length - m[1]!.length
    if (mask[start]) { continue }
    const slice = sliceToHardStop(text, start)
    const raw = await resolveSliceEnd(slice, resolveRel, pathKind)
    if (/[\\/]/.test(raw) && !/^[\\/]{2}/.test(raw)) {
      const hasExt = FILE_EXT_RE.test(raw) || DOTFILE_SEG_RE.test(raw)
      const exists = !hasExt && pathKind && issuerHome ? (await pathKind(resolveRel(raw))) === 'file' : false
      if (hasExt || exists) { pushSpan(start, start + raw.length, 'relative_path') }
    }
  }

  // 6. Unquoted bare filenames relative to `issuerHome` (including spaces, Chinese names, dotfiles, and protected names).
  const homeFiles = options?.issuerHomeFileNames ?? []
  const dotOrExtRe = /(?:\.[A-Za-z0-9]{1,12}|(?<![A-Za-z0-9_])\.(?:env(?:\.[A-Za-z0-9._-]+)?|npmrc|netrc))(?=$|\.(?![A-Za-z0-9_-])|[\s,;:!?)}\]>\u3001\u3002\uff0c\uff1b\uff1a\uff01\uff1f\uff08\uff09\u3010\u3011\u300a\u300b\u300c\u300d\u201c\u201d\u4e00-\u9fff])/g
  for (let m = dotOrExtRe.exec(text); m; m = dotOrExtRe.exec(text)) {
    const end = m.index + m[0].length
    if (isMasked(mask, m.index, end)) { continue }
    // Walk back to find clause start (up to 5 spaces or hard stop).
    let clauseStart = m.index
    let spaces = 0
    const wordStarts: number[] = []
    for (let j = m.index - 1; j >= 0; j -= 1) {
      const ch = text[j]!
      if (mask[j] || HARD_STOP_RE.test(ch) || ch === '/' || ch === '\\' || ch === ':') { break }
      if (ch === ' ' || ch === '\t') {
        if (j + 1 < m.index && text[j + 1] !== ' ' && text[j + 1] !== '\t') { wordStarts.push(j + 1) }
        spaces += 1
        if (spaces > 5) { break }
      }
      clauseStart = j
    }
    if (clauseStart < m.index && text[clauseStart] !== ' ' && text[clauseStart] !== '\t') {
      wordStarts.push(clauseStart)
    }
    const candStarts = [...new Set([...wordStarts, m.index])].sort((a, b) => a - b)
    let matchedStart: number | null = null
    if (pathKind && issuerHome) {
      for (const s of candStarts) {
        const cand = text.slice(s, end).trimStart()
        const realS = end - cand.length
        if (!cand || isMasked(mask, realS, end)) { continue }
        if ((await pathKind(resolveRel(cand))) === 'file') { matchedStart = realS; break }
      }
    }
    if (matchedStart === null && homeFiles.length > 0) {
      const clauseText = text.slice(clauseStart, end)
      let longest = 0
      for (const fname of homeFiles) {
        if (fname.length > longest && clauseText.endsWith(fname)) {
          const s = end - fname.length
          if (!isMasked(mask, s, end)) { matchedStart = s; longest = fname.length }
        }
      }
    }
    if (matchedStart === null) {
      const nearest = candStarts.at(-1) ?? m.index
      const single = text.slice(nearest, end).trimStart()
      if (PROTECTED_BARE_RE.test(single)) {
        matchedStart = end - single.length
      } else {
        const suffixHit = PROTECTED_BARE_SUFFIX_RE.exec(single)
        if (suffixHit?.[1]) { matchedStart = end - suffixHit[1].length }
      }
    }
    if (matchedStart !== null) { pushSpan(matchedStart, end, 'bare_filename') }
  }

  return spans.sort((a, b) => a.start - b.start)
}
