// Pure command-tokenization, pathspec-exclusion, and argument validation helpers for read-only git preflight.
import { withReadableDrivePaths } from '../pelago-direct/pelago-direct-command-quotes'
import { tokenizeStrictSingleCommand } from '../pelago-direct/pelago-direct-command-tokenizer'
import { isUnsafeGitArg } from '../pelago-direct/pelago-direct-readonly-git-rules'
import {
  extractGitLogFormatBody,
  isSafeGitLogFormatValue
} from '../pelago-direct/pelago-direct-readonly-git-subcommands'
import type { GovernedParsedToken } from '../pelago-direct/pelago-direct-worker-command'

export const GIT_CONTENT_SUBS = new Set(['diff', 'show', 'log'])
export const HEX_SHA_RE = /^[0-9a-f]{4,64}$/i
export const TRAILING_STDERR_RE = /[ \t]+2>\s?(?:&1|\/dev\/null|\$null|nul)$/i

const CONTENT_ORACLE_FLAG_RE = /^(?:-[SGL]|--pickaxe(?:-[a-z-]+)?(?:=.*)?|--raw)$/
const SAFE_EXCLUDE_PATHSPEC_RE =
  /^:(?:[!^]|\((?:exclude|glob|icase|literal|top)(?:,(?:exclude|glob|icase|literal|top))*\))[^\r\n]+$/
const FORBIDDEN_PATHSPEC_CHARS_RE = /[|&;<>`$\r\n]/

export function isSafeGitExcludePathspec(arg: string): boolean {
  if (
    !arg ||
    FORBIDDEN_PATHSPEC_CHARS_RE.test(arg) ||
    arg.includes('..') ||
    !SAFE_EXCLUDE_PATHSPEC_RE.test(arg)
  ) {
    return false
  }
  if (arg.startsWith(':(')) {
    const closeIdx = arg.indexOf(')')
    if (closeIdx === -1) {
      return false
    }
    const keywords = arg.slice(2, closeIdx).split(',')
    return keywords.includes('exclude') && arg.slice(closeIdx + 1).length > 0
  }
  return arg.length > 2
}

/** Strict tokenizer for pathspecs after `--`, allowing quoted negative pathspecs like `':!.env'` and `':(exclude).env'`. */
function tokenizeGitPathspecsAfterDd(raw: string): GovernedParsedToken[] | null {
  if (!raw || raw.includes('$(') || raw.includes('${') || /[\p{Cc}`]/u.test(raw)) {
    return null
  }
  const tokens: GovernedParsedToken[] = []
  let cur = ''
  let inTok = false
  let wasQuoted = false
  let quote: "'" | '"' | null = null
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!
    if (quote !== null) {
      if (ch === quote) {
        quote = null
        continue
      }
      if (/[&|<>^]/.test(ch) || (quote === '"' && ch === '$') || (ch === '\\' && raw[i + 1] === quote)) {
        return null
      }
      cur += ch
      continue
    }
    if (ch === ' ') {
      if (inTok) {
        tokens.push({ text: cur, wasQuoted, firstQuoteOffset: wasQuoted ? 0 : -1 })
        cur = ''
        inTok = false
        wasQuoted = false
      }
      continue
    }
    if (ch === "'" || ch === '"') {
      if (cur.length > 0) {
        return null
      }
      quote = ch
      inTok = true
      wasQuoted = true
      continue
    }
    if (/[;|&$`><(){}[\]~?#\\^%]/.test(ch)) {
      return null
    }
    cur += ch
    inTok = true
  }
  if (quote !== null) {
    return null
  }
  if (inTok) {
    tokens.push({ text: cur, wasQuoted, firstQuoteOffset: wasQuoted ? 0 : -1 })
  }
  return tokens
}

/** Splits a single `git` command view at the first unquoted `--`, keeping pre-`--` tokenization 100% strict. */
export function tokenizeGitContentView(
  rawView: string
): { beforeDd: GovernedParsedToken[]; afterDd: GovernedParsedToken[]; hasDd: boolean } | null {
  const cleaned = rawView.trim().replace(TRAILING_STDERR_RE, '').trim()
  let ddIndex = -1
  let quote: "'" | '"' | null = null
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i]!
    if (quote !== null) {
      if (ch === quote) {
        quote = null
      }
      continue
    }
    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }
    if (
      ch === '-' &&
      cleaned[i + 1] === '-' &&
      (i === 0 || cleaned[i - 1] === ' ') &&
      (i + 2 === cleaned.length || cleaned[i + 2] === ' ')
    ) {
      ddIndex = i
      break
    }
  }
  if (quote !== null) {
    return null
  }
  const beforeRaw = ddIndex === -1 ? cleaned : cleaned.slice(0, ddIndex).trim()
  const beforeDd = tokenizeStrictSingleCommand(withReadableDrivePaths(beforeRaw), {
    allowGitFormatQuotes: true
  })
  if (!beforeDd || beforeDd.length < 2) {
    return null
  }
  if (ddIndex === -1) {
    return { beforeDd, afterDd: [], hasDd: false }
  }
  const afterRaw = cleaned.slice(ddIndex + 2).trim()
  const afterDd = afterRaw ? tokenizeGitPathspecsAfterDd(withReadableDrivePaths(afterRaw)) : []
  return afterDd ? { beforeDd, afterDd, hasDd: true } : null
}

export function parseLeadingDashCAndSub(tokens: readonly GovernedParsedToken[]): {
  dashCDirs: string[]
  sub: string
  subArgs: GovernedParsedToken[]
} | null {
  const bin = tokens[0]
  if (!bin || bin.wasQuoted || !/^git(?:\.exe)?$/i.test(bin.text)) {
    return null
  }
  const dashCDirs: string[] = []
  let idx = 1
  while (idx < tokens.length) {
    const tok = tokens[idx]!
    if (!tok.wasQuoted && tok.text === '-C') {
      const dirTok = tokens[idx + 1]
      if (!dirTok || !dirTok.text.trim()) {
        return null
      }
      dashCDirs.push(dirTok.text)
      idx += 2
      continue
    }
    if (!tok.wasQuoted && tok.text === '--no-pager') {
      idx += 1
      continue
    }
    break
  }
  const subTok = tokens[idx]
  if (!subTok || subTok.wasQuoted || !GIT_CONTENT_SUBS.has(subTok.text)) {
    return null
  }
  return { dashCDirs, sub: subTok.text, subArgs: tokens.slice(idx + 1) }
}

export function validateBeforeDdArgs(sub: string, subArgs: readonly GovernedParsedToken[]): boolean {
  const texts = subArgs.map((t) => t.text)
  for (let i = 0; i < subArgs.length; i += 1) {
    const tok = subArgs[i]!
    const arg = tok.text
    if (CONTENT_ORACLE_FLAG_RE.test(arg) || isUnsafeGitArg(arg, tok.wasQuoted)) {
      return false
    }
    if (sub === 'log') {
      const fmt = extractGitLogFormatBody(arg)
      if (fmt !== null) {
        if (!isSafeGitLogFormatValue(fmt)) {
          return false
        }
      } else if (arg === '--format' || arg === '--pretty') {
        const next = texts[i + 1]
        if (!next || !isSafeGitLogFormatValue(next.replace(/^t?format:/, ''))) {
          return false
        }
        i += 1
      }
    } else if (/^--(?:format|pretty)(?:=|$)/.test(arg)) {
      return false
    }
  }
  return true
}

export function buildExcludeGuidance(
  originalView: string,
  hasDd: boolean,
  sensitiveFiles: readonly string[],
  useTopPrefix = false
): string {
  const listed = sensitiveFiles.slice(0, 5)
  const suffix = sensitiveFiles.length > 5 ? ` (+${sensitiveFiles.length - 5} more)` : ''
  const excludes = listed.map((file) => (useTopPrefix ? `':(top,exclude)${file}'` : `':!${file}'`))
  const altExcludes = listed.map((file) => `':(exclude)${file}'`)
  const trimmedView = originalView.trim().replace(TRAILING_STDERR_RE, '').trim()
  const example = hasDd
    ? `${trimmedView} ${excludes.join(' ')}`
    : `${trimmedView} -- . ${excludes.join(' ')}`
  return (
    `Nothing was run. That git command would show protected file(s): ${listed.join(', ')}${suffix}. ` +
    `Re-run with git pathspec exclusions so protected files are skipped, for example: \`${example}\` ` +
    `(or using ${altExcludes.join(' ')}).`
  )
}
