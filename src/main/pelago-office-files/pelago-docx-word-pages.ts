// Serialized, cached, sandboxed runner that asks local Windows Microsoft Word for exact .docx page counts.
// Keeps zero `electron` imports so headless `orcad` and CLI bundles stay plain-Node clean.
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { sha256Buffer } from '../pelago-grounding/pelago-document-source-constants'
import { isHeadlessRuntimeHost } from '../runtime/construction/runtime-desktop-surface'
import {
  buildCleanWindowsWordEnv,
  buildSystem32ExePath,
  removeTempRunDirBestEffort,
  resolveWordTempBaseDir,
  spawnWordProcessDefault,
  WORD_POWERSHELL_ARGS,
  type WordProcessSpawnRequest,
  type WordProcessSpawnResult
} from './pelago-docx-word-process'
import {
  parseWordRegistryCurVer,
  parseWordScriptOutputLine,
  type WordScriptEvent
} from './pelago-docx-word-protocol'
import { inspectDocxForWordOpen, type DocxWordSafetyCategory } from './pelago-docx-word-safety'
import {
  WORD_CLEANUP_OWNED_PID_PS_SCRIPT,
  WORD_DOCX_PATH_ENV,
  WORD_EXACT_PAGES_PS_SCRIPT,
  WORD_KILL_CREATED_UTC_ENV,
  WORD_KILL_PID_ENV
} from './pelago-docx-word-script'

export {
  buildCleanWindowsWordEnv,
  buildSystem32ExePath,
  resolveWordTempBaseDir,
  spawnWordProcessDefault,
  type WordProcessSpawnRequest,
  type WordProcessSpawnResult
}

export const WORD_PAGE_COUNT_TIMEOUT_MS = 40_000
export const WORD_PAGE_COUNT_CACHE_TTL_MS = 5 * 60 * 1000
export const WORD_UNAVAILABLE_MESSAGE =
  'Word is not available on this computer, so the page count is estimated.'

const REG_QUERY_TIMEOUT_MS = 5_000
const CLEANUP_TIMEOUT_MS = 5_000
const MAX_CACHE_ENTRIES = 64

export type WordExactPageCountResult =
  | { status: 'counted'; pages: number; lastPageFillPct?: number; cached: boolean }
  | { status: 'unavailable'; reason: 'not_windows' | 'headless' | 'not_installed'; message: string }
  | { status: 'refused'; category: DocxWordSafetyCategory; message: string }
  | { status: 'timeout'; message: string }
  | { status: 'failed'; message: string }

export type WordPageCountDeps = {
  platform?: NodeJS.Platform
  isHeadlessHost?: () => boolean
  systemRoot?: string
  baseEnv?: Readonly<Record<string, string | undefined>>
  tempBaseDir?: string
  timeoutMs?: number
  cacheTtlMs?: number
  now?: () => number
  spawnProcess?: (req: WordProcessSpawnRequest) => Promise<WordProcessSpawnResult>
}

export type WordPageCountInput = {
  bytes: Uint8Array
  sha256?: string
  label?: string
  signal?: AbortSignal
}

export type WordPageCounter = {
  count: (input: WordPageCountInput) => Promise<WordExactPageCountResult>
  peekCached?: (sha256: string) => { pages: number; lastPageFillPct?: number } | null
  clearCache: () => void
}

type CacheEntry = {
  pages: number
  lastPageFillPct?: number
  expiresAtMs: number
}

/** Creates a serialized, cached Word exact-page counter with injectable process & environment boundaries. */
export function createWordPageCounter(deps: WordPageCountDeps = {}): WordPageCounter {
  const cache = new Map<string, CacheEntry>()
  let queueTail: Promise<void> = Promise.resolve()

  const getNow = (): number => (deps.now ? deps.now() : Date.now())
  const getCacheTtlMs = (): number => deps.cacheTtlMs ?? WORD_PAGE_COUNT_CACHE_TTL_MS
  const getTimeoutMs = (): number => deps.timeoutMs ?? WORD_PAGE_COUNT_TIMEOUT_MS
  const spawnProc = deps.spawnProcess ?? spawnWordProcessDefault

  const readCache = (hash: string): CacheEntry | null => {
    const entry = cache.get(hash)
    if (!entry) {
      return null
    }
    if (entry.expiresAtMs <= getNow()) {
      cache.delete(hash)
      return null
    }
    cache.delete(hash)
    cache.set(hash, entry)
    return entry
  }

  const writeCache = (hash: string, pages: number, lastPageFillPct?: number): void => {
    if (cache.size >= MAX_CACHE_ENTRIES) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) {
        cache.delete(oldest)
      }
    }
    cache.set(hash, {
      pages,
      ...(lastPageFillPct !== undefined ? { lastPageFillPct } : {}),
      expiresAtMs: getNow() + getCacheTtlMs()
    })
  }

  const runSerialized = async <T>(
    signal: AbortSignal | undefined,
    task: () => Promise<T>
  ): Promise<T | null> => {
    const prior = queueTail
    let release!: () => void
    queueTail = new Promise<void>((r) => {
      release = r
    })
    try {
      await prior
      if (signal?.aborted) {
        return null
      }
      return await task()
    } finally {
      release()
    }
  }

  const count = async (input: WordPageCountInput): Promise<WordExactPageCountResult> => {
    const platform = deps.platform ?? process.platform
    if (platform !== 'win32') {
      return { status: 'unavailable', reason: 'not_windows', message: WORD_UNAVAILABLE_MESSAGE }
    }
    const isHeadless = deps.isHeadlessHost ?? isHeadlessRuntimeHost
    if (isHeadless()) {
      return { status: 'unavailable', reason: 'headless', message: WORD_UNAVAILABLE_MESSAGE }
    }

    const safety = inspectDocxForWordOpen(input.bytes, input.label)
    if (!safety.safe) {
      return {
        status: 'refused',
        category: safety.category,
        message: `Skipped opening in Word because ${safety.reason}; the page count is estimated.`
      }
    }

    const hash = input.sha256 ?? sha256Buffer(input.bytes)
    const cachedBeforeQueue = readCache(hash)
    if (cachedBeforeQueue) {
      return {
        status: 'counted',
        pages: cachedBeforeQueue.pages,
        ...(cachedBeforeQueue.lastPageFillPct !== undefined
          ? { lastPageFillPct: cachedBeforeQueue.lastPageFillPct }
          : {}),
        cached: true
      }
    }

    const baseEnv = deps.baseEnv ?? process.env
    const sysRoot = deps.systemRoot ?? baseEnv.SystemRoot ?? baseEnv.SYSTEMROOT
    const regExe = buildSystem32ExePath(sysRoot, 'reg.exe')
    const regRes = await spawnProc({
      executable: regExe,
      args: ['query', 'HKCR\\Word.Application\\CurVer', '/ve'],
      env: buildCleanWindowsWordEnv(baseEnv, {}),
      windowsHide: true,
      timeoutMs: REG_QUERY_TIMEOUT_MS,
      signal: input.signal
    })
    if (regRes.aborted || input.signal?.aborted) {
      return { status: 'failed', message: 'Page counting with Word was cancelled, so the page count is estimated.' }
    }
    if (regRes.timedOut || regRes.exitCode !== 0 || !parseWordRegistryCurVer(regRes.stdout)) {
      return { status: 'unavailable', reason: 'not_installed', message: WORD_UNAVAILABLE_MESSAGE }
    }

    const queuedResult = await runSerialized(input.signal, async (): Promise<WordExactPageCountResult> => {
      const cachedInQueue = readCache(hash)
      if (cachedInQueue) {
        return {
          status: 'counted',
          pages: cachedInQueue.pages,
          ...(cachedInQueue.lastPageFillPct !== undefined
            ? { lastPageFillPct: cachedInQueue.lastPageFillPct }
            : {}),
          cached: true
        }
      }

      const tempBase = resolveWordTempBaseDir(deps.tempBaseDir)
      const runDir = join(tempBase, `run-${randomUUID()}`)
      const tempDocxPath = join(runDir, 'document.docx')
      await mkdir(runDir, { recursive: true, mode: 0o700 })
      await writeFile(tempDocxPath, input.bytes, { mode: 0o600 })

      const psExe = buildSystem32ExePath(sysRoot, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      const events: {
        started: Extract<WordScriptEvent, { event: 'started' }> | null
        result: Extract<WordScriptEvent, { event: 'result' }> | null
        error: Extract<WordScriptEvent, { event: 'error' }> | null
      } = { started: null, result: null, error: null }

      const consumeLine = (line: string): void => {
        const ev = parseWordScriptOutputLine(line)
        if (!ev) {
          return
        }
        if (ev.event === 'started') {
          events.started = ev
        } else if (ev.event === 'result') {
          events.result = ev
        } else if (ev.event === 'error') {
          events.error = ev
        }
      }

      try {
        const runRes = await spawnProc({
          executable: psExe,
          args: WORD_POWERSHELL_ARGS,
          stdinText: WORD_EXACT_PAGES_PS_SCRIPT,
          env: buildCleanWindowsWordEnv(baseEnv, { [WORD_DOCX_PATH_ENV]: tempDocxPath }),
          windowsHide: true,
          timeoutMs: getTimeoutMs(),
          signal: input.signal,
          onStdoutLine: consumeLine
        })

        // Also parse buffered stdout in case an injected fake runner returns stdout without calling onStdoutLine.
        if (!events.result && !events.error && runRes.stdout) {
          for (const line of runRes.stdout.split(/\r?\n/)) {
            consumeLine(line)
          }
        }

        if (runRes.timedOut || runRes.aborted) {
          if (events.started?.ownedPid) {
            await spawnProc({
              executable: psExe,
              args: WORD_POWERSHELL_ARGS,
              stdinText: WORD_CLEANUP_OWNED_PID_PS_SCRIPT,
              env: buildCleanWindowsWordEnv(baseEnv, {
                [WORD_KILL_PID_ENV]: String(events.started.ownedPid),
                [WORD_KILL_CREATED_UTC_ENV]: events.started.createdUtc ?? ''
              }),
              windowsHide: true,
              timeoutMs: CLEANUP_TIMEOUT_MS
            }).catch(() => undefined)
          }
          if (runRes.timedOut) {
            const secs = Math.round(getTimeoutMs() / 1000)
            return {
              status: 'timeout',
              message: `Word timed out after ${secs}s while counting pages, so the page count is estimated.`
            }
          }
          return {
            status: 'failed',
            message: 'Page counting with Word was cancelled, so the page count is estimated.'
          }
        }

        if (events.result) {
          writeCache(hash, events.result.pages, events.result.lastPageFillPct)
          return {
            status: 'counted',
            pages: events.result.pages,
            ...(events.result.lastPageFillPct !== undefined
              ? { lastPageFillPct: events.result.lastPageFillPct }
              : {}),
            cached: false
          }
        }

        const detail = events.error?.message || 'Word did not return a page count.'
        return {
          status: 'failed',
          message: `Word could not count pages (${detail}), so the page count is estimated.`
        }
      } finally {
        await removeTempRunDirBestEffort(runDir)
      }
    })

    return (
      queuedResult ?? {
        status: 'failed',
        message: 'Page counting with Word was cancelled, so the page count is estimated.'
      }
    )
  }

  const peekCached = (hash: string): { pages: number; lastPageFillPct?: number } | null => {
    const hit = readCache(hash)
    if (!hit) { return null }
    return hit.lastPageFillPct !== undefined ? { pages: hit.pages, lastPageFillPct: hit.lastPageFillPct } : { pages: hit.pages }
  }
  return { count, peekCached, clearCache: () => cache.clear() }
}

const SLOT = Symbol.for('pelago.office.wordPageCounter')
type CounterSlot = { [SLOT]?: WordPageCounter | null }

const defaultCounter = createWordPageCounter()

export function getActiveWordPageCounter(): WordPageCounter {
  return (globalThis as unknown as CounterSlot)[SLOT] ?? defaultCounter
}

/** Test-only override for injecting a fake Word page counter into `read_file` integration tests. */
export function setWordPageCounterForTests(counter: WordPageCounter | null): void {
  ;(globalThis as unknown as CounterSlot)[SLOT] = counter
}

export function resetWordPageCounterForTests(): void {
  ;(globalThis as unknown as CounterSlot)[SLOT] = null
  defaultCounter.clearCache()
}
