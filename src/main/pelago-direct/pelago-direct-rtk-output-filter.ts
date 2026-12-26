// Safe Post-Policy RTK Shell Output Compressor (Tension B compliant: runs 100% AFTER policy, argv & DLP scrub).
import { randomUUID } from 'node:crypto'
import type { PelagoUsageScope } from '../../shared/ztc-bots/pelago-model-finops-types'

export type RtkCommandFamily =
  | 'vitest'
  | 'jest'
  | 'pytest'
  | 'cargo'
  | 'tsc'
  | 'eslint'
  | 'git_log'
  | 'git_diff'

export type RtkCompressionMetrics = {
  family: RtkCommandFamily | null
  applied: boolean
  rawChars: number
  compressedChars: number
  estimatedRawTokens: number
  estimatedCompressedTokens: number
  savedTokens: number
  savingsPercent: number
}

export type RtkFilterResult = { stdout: string; stderr: string; metrics: RtkCompressionMetrics }

const CR_SPINNER_RE = /^[^\n]*\r(?=[^\n])/gm
const LOCKFILE_DIFF_RE =
  /^diff --git a\/(?:.*(?:pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Cargo\.lock|poetry\.lock)) b\//i
const PASSING_TEST_LINE_RE =
  /^\s*(?:[\u2713\u2714\u25cb\u25cf]|PASS\b|ok\b|stdout\s*\||stderr\s*\||\[PASS\]|\.\.\.\s*ok\b)/
const PYTEST_PASS_LINE_RE = /\s+PASSED(?:\s+\[\s*\d+%\])?\s*$/
const CARGO_NOISE_LINE_RE =
  /^\s*(?:Compiling|Downloading|Downloaded|Fresh|Checking|Updating|Locking|Blocking|Finished\s+`?\w+`?|Running\s+unittests|Running\s+tests\/|Doc-tests)\b|^test\s+\S+\s+\.\.\.\s+ok\s*$/
const ERROR_KEEP_RE =
  /(?:FAIL|FAILED|ERROR|Error:|AssertionError|TypeError|ReferenceError|SyntaxError|Traceback|Exception|panic|panicked|error\s+TS\d+|error\[E\d+\]|warning:|-->\s+\S+:\d+|\bat\s+.*:\d+:\d+|File\s+"[^"]+",\s+line\s+\d+|Expected:|Received:|assert\b)/i
const SUMMARY_KEEP_RE =
  /(?:Test Files|Tests\s+\d|Snapshots\s+\d|Duration\s+\d|Time:\s+|Suites:|test result:|Found\s+\d+\s+errors?|problems?\s*\(|short test summary info|={3,}\s*\d+.*(?:passed|failed|error)|^\s*\d+\s+files?\s+changed\b)/i

export function estimateTextTokens(text: string): number {
  return text ? Math.max(1, Math.ceil(Buffer.byteLength(text, 'utf8') / 4)) : 0
}

/** Classifies the original command string strictly AFTER execution (never mutates commands). */
export function detectRtkCommandFamily(originalCommand: string): RtkCommandFamily | null {
  const cmd = originalCommand.trim()
  if (!cmd) { return null }
  if (/\bvitest\b/i.test(cmd)) { return 'vitest' }
  if (/\bjest\b/i.test(cmd)) { return 'jest' }
  if (/\bpytest\b|\bpy\.test\b/i.test(cmd)) { return 'pytest' }
  if (/\bcargo\s+(?:test|check|build|clippy|nextest)\b/i.test(cmd)) { return 'cargo' }
  if (/\btsc\b|\btypecheck\b|\btc:(?:node|web|cli)\b/i.test(cmd)) { return 'tsc' }
  if (/\beslint\b|\boxlint\b|\blint(?::|\b)/i.test(cmd)) { return 'eslint' }
  if (/\bgit(?:\.exe)?\s+diff\b/i.test(cmd)) { return 'git_diff' }
  if (/\bgit(?:\.exe)?\s+log\b/i.test(cmd)) { return 'git_log' }
  return null
}

function stripAnsiEscapes(text: string): string {
  if (!text.includes('\x1b')) {
    return text
  }
  let out = ''
  let i = 0
  while (i < text.length) {
    if (text.charCodeAt(i) === 0x1b) {
      const next = text.charCodeAt(i + 1)
      if (next === 0x5b) {
        i += 2
        while (i < text.length && (text.charCodeAt(i) < 0x40 || text.charCodeAt(i) > 0x7e)) { i += 1 }
        i += 1
        continue
      }
      if (next === 0x5d) {
        i += 2
        while (i < text.length && text.charCodeAt(i) !== 0x07) {
          if (text.charCodeAt(i) === 0x1b && text.charCodeAt(i + 1) === 0x5c) { i += 2; break }
          i += 1
        }
        if (text.charCodeAt(i) === 0x07) { i += 1 }
        continue
      }
    }
    out += text[i]!
    i += 1
  }
  return out
}

const stripAnsi = (text: string): string => stripAnsiEscapes(text).replace(CR_SPINNER_RE, '')

function compressTestRunnerStream(text: string, family: 'vitest' | 'jest' | 'pytest' | 'cargo'): string {
  const kept: string[] = []
  let collapsed = 0
  let inFailure = false
  const flush = () => {
    if (collapsed > 0) {
      kept.push(`[rtk:${family} collapsed ${collapsed} passing/progress lines]`)
      collapsed = 0
    }
  }
  for (const rawLine of stripAnsi(text).split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    const trimmed = line.trim()
    if (!trimmed) {
      if (inFailure) { kept.push('') }
      continue
    }
    if (SUMMARY_KEEP_RE.test(line)) { inFailure = false; flush(); kept.push(line); continue }
    if (ERROR_KEEP_RE.test(line)) { inFailure = true; flush(); kept.push(line); continue }
    const isNoise =
      (family === 'pytest' && (PYTEST_PASS_LINE_RE.test(line) || /^[.s]+(?:\s+\[\s*\d+%\])?$/.test(trimmed) || /^collecting\s/i.test(trimmed))) ||
      (family === 'cargo' && CARGO_NOISE_LINE_RE.test(line)) ||
      ((family === 'vitest' || family === 'jest') && (PASSING_TEST_LINE_RE.test(line) || /^RUN\s+v\d/i.test(trimmed) || /^Determining test suites/i.test(trimmed)))
    if (isNoise) { inFailure = false; collapsed += 1; continue }
    if (inFailure) { kept.push(line) } else if (/^\s*(?:failures:|stdout:|stderr:)/i.test(line)) { inFailure = true; flush(); kept.push(line) } else { collapsed += 1 }
  }
  flush()
  return kept.join('\n')
}

function compressCompilerOrLinterStream(text: string, family: 'tsc' | 'eslint'): string {
  const kept: string[] = []
  const seen = new Set<string>()
  let collapsed = 0
  for (const rawLine of stripAnsi(text).split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    const trimmed = line.trim()
    if (!trimmed) { continue }
    const isDiag =
      ERROR_KEEP_RE.test(line) || SUMMARY_KEEP_RE.test(line) ||
      /^\S+\(\d+,\d+\):\s*(?:error|warning)\b/i.test(trimmed) ||
      /^\S+:\d+:\d+\b/.test(trimmed) || /^\s+\d+:\d+\s+(?:error|warning)\b/i.test(line) || /^[\u00d7x]\s+/.test(trimmed)
    if (isDiag) {
      if (seen.has(trimmed)) { collapsed += 1; continue }
      seen.add(trimmed)
      kept.push(line)
    } else { collapsed += 1 }
  }
  if (collapsed > 0) { kept.push(`[rtk:${family} collapsed ${collapsed} verbose/duplicate lines]`) }
  return kept.join('\n')
}

function compressGitDiffStream(text: string): string {
  const kept: string[] = []
  let skipLockfile = false
  let lockfileSkipped = 0
  let contextRun = 0
  const flushCtx = () => {
    if (contextRun > 0) { kept.push(` [rtk:git_diff collapsed ${contextRun} unchanged context lines]`); contextRun = 0 }
  }
  const flushLock = () => {
    if (lockfileSkipped > 0) { kept.push(`[rtk:git_diff collapsed ${lockfileSkipped} lockfile diff lines]`); lockfileSkipped = 0 }
  }
  for (const line of stripAnsi(text).split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) { flushCtx(); flushLock(); skipLockfile = LOCKFILE_DIFF_RE.test(line); kept.push(line); continue }
    if (skipLockfile) { lockfileSkipped += 1; continue }
    if (/^(?:@@|\+\+\+ |--- |[+-]|rename |new file |deleted file )/.test(line) || SUMMARY_KEEP_RE.test(line)) {
      flushCtx(); kept.push(line); continue
    }
    if (line.startsWith('index ') || line.startsWith(' ')) { contextRun += 1; continue }
    flushCtx(); kept.push(line)
  }
  flushCtx(); flushLock()
  return kept.join('\n')
}

function compressGitLogStream(text: string): string {
  const kept: string[] = []
  let collapsed = 0
  for (const rawLine of stripAnsi(text).split(/\r?\n/)) {
    const line = rawLine.trimEnd()
    const trimmed = line.trim()
    if (!trimmed) { collapsed += 1; continue }
    if (trimmed.startsWith('commit ') && trimmed.length >= 47) { kept.push(`commit ${trimmed.slice(7, 15)}`); continue }
    if (/^(?:Merge:|Signed-off-by:|Co-authored-by:|Reviewed-by:)/i.test(trimmed)) { collapsed += 1; continue }
    kept.push(line)
  }
  if (collapsed > 0) { kept.push(`[rtk:git_log collapsed ${collapsed} metadata/blank lines]`) }
  return kept.join('\n')
}

function compressByFamily(text: string, family: RtkCommandFamily): string {
  if (!text.trim()) { return text }
  if (family === 'tsc' || family === 'eslint') { return compressCompilerOrLinterStream(text, family) }
  if (family === 'git_diff') { return compressGitDiffStream(text) }
  if (family === 'git_log') { return compressGitLogStream(text) }
  return compressTestRunnerStream(text, family)
}

function identityResult(stdout: string, stderr: string, family: RtkCommandFamily | null, rawChars: number, rawTokens: number): RtkFilterResult {
  return {
    stdout, stderr,
    metrics: { family, applied: false, rawChars, compressedChars: rawChars, estimatedRawTokens: rawTokens, estimatedCompressedTokens: rawTokens, savedTokens: 0, savingsPercent: 0 }
  }
}

/** Pure post-scrub stdout/stderr compressor (runs strictly AFTER policy, safe git argv, and DLP scrub). */
export function compressPostScrubShellOutput(input: {
  originalCommand: string
  stdout: string
  stderr: string
  enabled?: boolean
}): RtkFilterResult {
  const rawCombined = `${input.stdout}${input.stderr}`
  const rawChars = rawCombined.length
  const rawTokens = estimateTextTokens(rawCombined)
  const family = detectRtkCommandFamily(input.originalCommand)
  if (input.enabled === false || !family || rawChars < 240) {
    return identityResult(input.stdout, input.stderr, family, rawChars, rawTokens)
  }
  const nextStdout = compressByFamily(input.stdout, family)
  const nextStderr = compressByFamily(input.stderr, family)
  const compressedCombined = `${nextStdout}${nextStderr}`
  const compressedChars = compressedCombined.length
  const compressedTokens = estimateTextTokens(compressedCombined)
  const savedTokens = Math.max(0, rawTokens - compressedTokens)
  if (compressedChars >= rawChars || savedTokens <= 0) {
    return identityResult(input.stdout, input.stderr, family, rawChars, rawTokens)
  }
  const savingsPercent = Math.min(99, Math.round((savedTokens / Math.max(1, rawTokens)) * 100))
  return {
    stdout: nextStdout,
    stderr: nextStderr,
    metrics: { family, applied: true, rawChars, compressedChars, estimatedRawTokens: rawTokens, estimatedCompressedTokens: compressedTokens, savedTokens, savingsPercent }
  }
}

export type RtkFinopsRecorderTarget = {
  recordOutputCompressionEvent: (event: {
    id: string; sessionId: string; botId?: string | null; commandFamily: string
    rawTokens: number; compressedTokens: number; savedTokens: number; usageScope?: PelagoUsageScope; createdAt?: number
  }) => boolean | Promise<boolean>
}

/** Records honest post-policy RTK token savings into the Model Routing Center FinOps ledger. */
export function recordRtkCompressionToFinopsLedger(
  ledger: RtkFinopsRecorderTarget | null | undefined,
  metrics: RtkCompressionMetrics,
  meta: { sessionId: string; botId?: string | null; usageScope?: PelagoUsageScope; now?: number }
): boolean {
  if (!ledger || !metrics.applied || !metrics.family || metrics.savedTokens <= 0) { return false }
  try {
    const res = ledger.recordOutputCompressionEvent({
      id: `rtk:${randomUUID()}`, sessionId: meta.sessionId, botId: meta.botId ?? null,
      commandFamily: metrics.family, rawTokens: metrics.estimatedRawTokens,
      compressedTokens: metrics.estimatedCompressedTokens, savedTokens: metrics.savedTokens,
      usageScope: meta.usageScope ?? (meta.botId ? 'company' : 'engineering'), createdAt: meta.now ?? Date.now()
    })
    if (res && typeof (res as Promise<boolean>).catch === 'function') {
      void (res as Promise<boolean>).catch(() => false)
      return true
    }
    return Boolean(res)
  } catch { return false }
}

/** Shared post-scrub RTK compression + FinOps recording helper for native & WSL shell branches. */
export function applyPostScrubRtkFilterAndRecord(input: {
  originalCommand: string
  scrubbedStdout: string
  scrubbedStderr: string
  enabled?: boolean
  ledger?: RtkFinopsRecorderTarget | null
  sessionId: string
  botId?: string | null
  onRecorded?: (metrics: RtkCompressionMetrics) => void
}): RtkFilterResult & { footerLine?: string } {
  const filtered = compressPostScrubShellOutput({
    originalCommand: input.originalCommand,
    stdout: input.scrubbedStdout,
    stderr: input.scrubbedStderr,
    enabled: input.enabled === true
  })
  if (filtered.metrics.applied) {
    recordRtkCompressionToFinopsLedger(input.ledger, filtered.metrics, {
      sessionId: input.sessionId,
      botId: input.botId
    })
    input.onRecorded?.(filtered.metrics)
    return {
      ...filtered,
      footerLine: `[rtk_savings family=${filtered.metrics.family} saved_tokens=${filtered.metrics.savedTokens} savings_pct=${filtered.metrics.savingsPercent}%]`
    }
  }
  return filtered
}
