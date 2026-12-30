// Pure parsers and PID-ownership matcher for local Microsoft Word page counting.
// All regex literals remain 100% 7-bit ASCII for headless `orcad` bundle compliance.
import { WORD_JSON_PREFIX } from './pelago-docx-word-script'

export type WordScriptEvent =
  | { event: 'started'; ownedPid: number | null; createdUtc: string | null }
  | { event: 'result'; pages: number; lastPageFillPct?: number }
  | { event: 'error'; code: string; message: string }

export type WordProcessSnapshot = {
  pid: number
  commandLine: string
  createdAtMs: number
}

const REG_CURVER_RE = /\bWord\.Application\.\d+\b/i
const AUTOMATION_FLAG_RE = /(?:^|\s)\/Automation(?:\s|$)/i
const EMBEDDING_FLAG_RE = /(?:^|\s)-Embedding(?:\s|$)/i

/** Extracts the installed Word ProgID version from `reg.exe query HKCR\Word.Application\CurVer /ve`. */
export function parseWordRegistryCurVer(stdout: string): string | null {
  const match = REG_CURVER_RE.exec(stdout)
  return match ? match[0]! : null
}

/** True when a `WINWORD.EXE` command line carries COM automation flags (`/Automation` and `-Embedding`). */
export function isWordAutomationCommandLine(commandLine: string): boolean {
  return AUTOMATION_FLAG_RE.test(commandLine) && EMBEDDING_FLAG_RE.test(commandLine)
}

/** Pure TS mirror of the script's process-ownership rule: returns the unique new automation Word PID or null if uncertain. */
export function identifyOwnedWordProcess(input: {
  beforePids: ReadonlySet<number>
  after: readonly WordProcessSnapshot[]
  windowStartMs: number
  windowEndMs: number
}): WordProcessSnapshot | null {
  const minMs = input.windowStartMs - 2_000
  const maxMs = input.windowEndMs + 5_000
  const candidates = input.after.filter(
    (proc) =>
      Number.isInteger(proc.pid) &&
      proc.pid > 0 &&
      !input.beforePids.has(proc.pid) &&
      isWordAutomationCommandLine(proc.commandLine) &&
      proc.createdAtMs >= minMs &&
      proc.createdAtMs <= maxMs
  )
  return candidates.length === 1 ? candidates[0]! : null
}

/** Parses one prefixed JSON event line emitted by `WORD_EXACT_PAGES_PS_SCRIPT`; returns null for unrelated lines. */
export function parseWordScriptOutputLine(rawLine: string): WordScriptEvent | null {
  const trimmed = rawLine.trim()
  if (!trimmed.startsWith(WORD_JSON_PREFIX)) {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed.slice(WORD_JSON_PREFIX.length))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null
  }
  const rec = parsed as Record<string, unknown>
  if (rec.event === 'started') {
    const ownedPid =
      typeof rec.ownedPid === 'number' && Number.isInteger(rec.ownedPid) && rec.ownedPid > 0
        ? rec.ownedPid
        : null
    const createdUtc =
      typeof rec.createdUtc === 'string' && rec.createdUtc.trim().length > 0
        ? rec.createdUtc.trim()
        : null
    return { event: 'started', ownedPid, createdUtc }
  }
  if (rec.event === 'result') {
    const pages = rec.pages
    if (typeof pages !== 'number' || !Number.isInteger(pages) || pages < 1 || pages > 100_000) {
      return null
    }
    const rawPct = rec.lastPageFillPct
    const lastPageFillPct =
      typeof rawPct === 'number' && Number.isFinite(rawPct) && rawPct >= 0 && rawPct <= 100
        ? Math.round(rawPct)
        : undefined
    return {
      event: 'result',
      pages,
      ...(lastPageFillPct !== undefined ? { lastPageFillPct } : {})
    }
  }
  if (rec.event === 'error') {
    return {
      event: 'error',
      code: typeof rec.code === 'string' ? rec.code : 'word_error',
      message: typeof rec.message === 'string' ? rec.message : 'Word failed to count pages.'
    }
  }
  return null
}
