// Sandboxed `list_files` and `grep` tools backed by bundled ripgrep and @orca/process-host.
import { runProcess } from '@orca/process-host'
import { bundledRipgrepCommand } from '../ripgrep/bundled-ripgrep-path'
import { spawnBundledRipgrep } from '../ripgrep/bundled-ripgrep-spawn'
import { runBundledRipgrepTextSearch } from '../ripgrep/bundled-ripgrep-text-search'
import { resolveBundledRipgrepWslRouting } from '../ripgrep/bundled-ripgrep-wsl-routing'
import type { ExternalWriteScope } from '../bots/owner-named-places/owner-named-write-policy'
import {
  isSensitiveWorkspaceSecretPath,
  resolveSandboxedDirPath,
  toDisplayRelPath
} from './pelago-direct-path-sandbox'
import { getSessionWorkspaceBridge } from './workspace-bridge/direct-workspace-bridge'
import {
  EXTERNAL_SEARCH_EXCLUDE_PATTERN,
  hasSensitiveExternalRelativePath
} from './pelago-direct-readonly-allowlist'

const MAX_LIST_RESULTS = 1000
const DEFAULT_LIST_RESULTS = 200
const MAX_GREP_RESULTS = 500
const DEFAULT_GREP_RESULTS = 100
const MAX_GREP_LINE_CHARS = 1000
const LIST_FILES_TIMEOUT_MS = 15_000
const LIST_FILES_MAX_BYTES = 2 * 1024 * 1024

const SAFE_SEARCH_ENV_KEYS = new Set([
  'PATH', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'LANG', 'LC_ALL', 'LC_CTYPE'
])

export type DirectSearchToolOutput = {
  text: string
  isError: boolean
}

export type DirectSearchToolContext = {
  launchDirectory: string
  sessionId?: string
  actsForOwner?: boolean
  forceLocal?: boolean
  readonlyAllowedDirs?: readonly string[]
  writableAllowedDirs?: readonly string[]
  externalWriteScope?: ExternalWriteScope
  signal?: AbortSignal
}

const LOCAL_SECRET_SEARCH_EXCLUDE_PATTERN =
  '.env,.envrc,.npmrc,.netrc,.pypirc,.pgpass,.gitconfig,.git-credentials,.git/**,.orca/**,' +
  '.ssh/**,.aws/**,.kube/**,.docker/**,.gnupg/**,id_rsa*,id_ed25519*,id_ecdsa*,id_dsa*,' +
  'bot-tool-credentials*,pelago-*-keys*,pelago-credential-vault*,*.pem,*.key,*.p12,*.pfx,' +
  '*.p8,*.ppk,*.kdbx,*.jks,*.keystore,*.sqlite,*.sqlite3,*.sqlite-wal,*.sqlite-shm,*.db,*.enc,*.enc.bak'

function buildMinimalSearchEnv(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string' && SAFE_SEARCH_ENV_KEYS.has(k.toUpperCase())) {
      out[k] = v
    }
  }
  return out
}

function optionalString(args: Record<string, unknown>, key: string): string | undefined {
  const val = args[key]
  return typeof val === 'string' && val.trim().length > 0 ? val : undefined
}

function optionalPositiveInt(args: Record<string, unknown>, key: string): number | undefined {
  const val = args[key]
  if (val === undefined) {
    return undefined
  }
  if (typeof val !== 'number' || !Number.isFinite(val) || Math.floor(val) < 1) {
    throw new Error(`Argument "${key}" must be an integer >= 1.`)
  }
  return Math.floor(val)
}

export async function runRipgrepFilesWsl(
  rgArgs: string[], dirPath: string, wslRouting: ReturnType<typeof resolveBundledRipgrepWslRouting>, signal?: AbortSignal
): Promise<{ stdout: string; stderr: string; code: number | null; timedOut: boolean; outputTruncated: boolean }> {
  return new Promise((resolve) => {
    const child = spawnBundledRipgrep(rgArgs, { cwd: dirPath, env: buildMinimalSearchEnv(), stdio: ['ignore', 'pipe', 'pipe'], ...wslRouting })
    let stdoutBytes = 0
    const outChunks: Buffer[] = []
    const errChunks: Buffer[] = []
    let truncated = false
    let timedOut = false
    let done = false
    const finish = (code: number | null): void => {
      if (done) { return }
      done = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve({ stdout: Buffer.concat(outChunks).toString('utf8'), stderr: Buffer.concat(errChunks).toString('utf8'), code, timedOut, outputTruncated: truncated })
    }
    const onAbort = (): void => { child.kill(); finish(null) }
    const timer = setTimeout(() => { timedOut = true; child.kill(); finish(null) }, LIST_FILES_TIMEOUT_MS)
    signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdoutBytes + chunk.byteLength > LIST_FILES_MAX_BYTES) {
        const room = Math.max(0, LIST_FILES_MAX_BYTES - stdoutBytes)
        if (room > 0) { outChunks.push(chunk.subarray(0, room)); stdoutBytes += room }
        truncated = true; child.kill(); return
      }
      outChunks.push(chunk); stdoutBytes += chunk.byteLength
    })
    child.stderr?.on('data', (chunk: Buffer) => { if (errChunks.length < 16) { errChunks.push(chunk) } })
    child.once('error', () => finish(null))
    child.once('close', (code) => finish(code))
  })
}

/** Lists non-ignored files beneath the sandboxed directory without following symlinks or rc files. */
export async function execDirectListFiles(
  args: Record<string, unknown>,
  ctx: DirectSearchToolContext
): Promise<DirectSearchToolOutput> {
  if (ctx.signal?.aborted) { return { text: 'list_files aborted.', isError: true } }
  if (!ctx.forceLocal && ctx.sessionId) {
    const bridge = getSessionWorkspaceBridge(ctx.sessionId)
    if (bridge && bridge.kind !== 'local') {
      return bridge.listFiles(
        { path: optionalString(args, 'path'), query: optionalString(args, 'query'), maxResults: optionalPositiveInt(args, 'max_results') },
        { signal: ctx.signal, readonlyAllowedDirs: ctx.readonlyAllowedDirs, writableAllowedDirs: ctx.writableAllowedDirs }
      )
    }
  }
  const { realRoot, dirPath, displayPath, isExternalReadonly } = await resolveSandboxedDirPath(
    ctx.launchDirectory,
    optionalString(args, 'path'),
    ctx.readonlyAllowedDirs?.length || ctx.writableAllowedDirs?.length || ctx.externalWriteScope
      ? {
          readonlyAllowedDirs: ctx.readonlyAllowedDirs,
          writableAllowedDirs: ctx.writableAllowedDirs,
          externalWriteScope: ctx.externalWriteScope
        }
      : undefined
  )
  const query = optionalString(args, 'query')?.trim().toLowerCase()
  const limit = Math.min(
    MAX_LIST_RESULTS,
    optionalPositiveInt(args, 'max_results') ?? DEFAULT_LIST_RESULTS
  )
  const rgArgs = ['--no-config', '--files', '--hidden', '--glob', '!.git', '--color=never', '--no-follow', '.']
  const wslRouting = resolveBundledRipgrepWslRouting(dirPath, undefined)
  const res = wslRouting.wslDistroForOutput
    ? await runRipgrepFilesWsl(rgArgs, dirPath, wslRouting, ctx.signal)
    : await runProcess({
        program: bundledRipgrepCommand({ wsl: false }), args: rgArgs, cwd: dirPath,
        env: buildMinimalSearchEnv(), timeoutMs: LIST_FILES_TIMEOUT_MS, maxOutputBytes: LIST_FILES_MAX_BYTES,
        terminationBarrier: true, signal: ctx.signal
      })
  if (ctx.signal?.aborted) {
    return { text: 'list_files aborted.', isError: true }
  }
  if (res.timedOut) {
    return { text: `list_files timed out after ${LIST_FILES_TIMEOUT_MS}ms.`, isError: true }
  }
  let rawStdout = res.stdout
  if (res.outputTruncated) {
    const lastNl = rawStdout.lastIndexOf('\n')
    rawStdout = lastNl === -1 ? '' : rawStdout.slice(0, lastNl)
  }
  const hasEntries = rawStdout.trim().length > 0
  if (res.code !== 0 && res.code !== 1 && !(res.code === 2 && hasEntries) && !res.outputTruncated) {
    const errText = res.stderr.trim() || `ripgrep exited with code ${String(res.code)}`
    return { text: `list_files failed: ${errText}`, isError: true }
  }
  const prefix = displayPath === '.' ? '' : `${displayPath}/`
  let skippedSensitive = 0
  const all = rawStdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(/^\.[\\/]/, '').replaceAll('\\', '/'))
    .map((line) => `${prefix}${line}`)
    .filter((line) => {
      if (
        isSensitiveWorkspaceSecretPath(line) ||
        (isExternalReadonly && hasSensitiveExternalRelativePath(line))
      ) {
        skippedSensitive += 1
        return false
      }
      return true
    })
    .filter((line) => !query || line.toLowerCase().includes(query))
    .toSorted()
  const shown = all.slice(0, limit)
  const notes: string[] = []
  if (skippedSensitive > 0 && ctx.actsForOwner !== false) {
    notes.push(`(skipped ${skippedSensitive} sensitive credential file(s))`)
  }
  if (all.length > limit) {
    notes.push(`… (${all.length - limit} more files omitted)`)
  }
  if (res.outputTruncated) {
    notes.push('… (file listing output hit 2 MiB capture limit; narrow with `path`)')
  }
  if (res.code === 2 && res.stderr.trim()) {
    notes.push(`[warning: some paths unreadable: ${res.stderr.trim().slice(0, 200)}]`)
  }
  const suffix = notes.length > 0 ? `\n${notes.join('\n')}` : ''
  const relLabel = isExternalReadonly
    ? displayPath === '.'
      ? realRoot
      : `${realRoot} (${displayPath})`
    : toDisplayRelPath(realRoot, dirPath)
  if (shown.length === 0) {
    return {
      text: `No files found under ${relLabel}. (Directory is currently empty; do not use run_shell ls/dir to re-check.)${suffix}`,
      isError: false
    }
  }
  return {
    text: `Files under ${relLabel} (${shown.length}/${all.length}):\n${shown.join('\n')}${suffix}`,
    isError: false
  }
}

/** Searches text files beneath the sandboxed directory via bundled ripgrep. */
export async function execDirectGrep(
  args: Record<string, unknown>,
  ctx: DirectSearchToolContext
): Promise<DirectSearchToolOutput> {
  if (ctx.signal?.aborted) { return { text: 'grep aborted.', isError: true } }
  const rawPattern = args.pattern
  if (typeof rawPattern !== 'string' || !rawPattern) {
    throw new Error('Missing or empty string argument "pattern".')
  }
  if (!ctx.forceLocal && ctx.sessionId) {
    const bridge = getSessionWorkspaceBridge(ctx.sessionId)
    if (bridge && bridge.kind !== 'local') {
      return bridge.grep(
        {
          pattern: rawPattern, path: optionalString(args, 'path'), glob: optionalString(args, 'glob'),
          caseSensitive: args.case_sensitive === true, regex: args.regex === true, maxResults: optionalPositiveInt(args, 'max_results')
        },
        { signal: ctx.signal, readonlyAllowedDirs: ctx.readonlyAllowedDirs, writableAllowedDirs: ctx.writableAllowedDirs }
      )
    }
  }
  const { dirPath, displayPath, isExternalReadonly } = await resolveSandboxedDirPath(
    ctx.launchDirectory,
    optionalString(args, 'path'),
    ctx.readonlyAllowedDirs?.length || ctx.writableAllowedDirs?.length || ctx.externalWriteScope
      ? {
          readonlyAllowedDirs: ctx.readonlyAllowedDirs,
          writableAllowedDirs: ctx.writableAllowedDirs,
          externalWriteScope: ctx.externalWriteScope
        }
      : undefined
  )
  const maxResults = Math.min(
    MAX_GREP_RESULTS,
    optionalPositiveInt(args, 'max_results') ?? DEFAULT_GREP_RESULTS
  )
  const includePattern = optionalString(args, 'glob')
  const wslRouting = resolveBundledRipgrepWslRouting(dirPath, undefined)
  const result = await runBundledRipgrepTextSearch({
    options: {
      query: rawPattern,
      rootPath: dirPath,
      caseSensitive: args.case_sensitive === true,
      useRegex: args.regex === true,
      ...(includePattern ? { includePattern } : {}),
      excludePattern: isExternalReadonly
        ? EXTERNAL_SEARCH_EXCLUDE_PATTERN
        : LOCAL_SECRET_SEARCH_EXCLUDE_PATTERN,
      maxResults
    },
    rootPath: dirPath,
    // Resolve paths relative to `dirPath`, then prepend `displayPath` so subdir prefixes stay intact.
    resultRootPath: dirPath,
    ...wslRouting,
    signal: ctx.signal,
    onSpawn: () => () => undefined
  })
  const prefix = displayPath === '.' ? '' : `${displayPath}/`
  const lines: string[] = []
  let skippedSensitive = 0
  for (const file of result.files) {
    const cleanRel = file.relativePath.replace(/^\.[\\/]/, '').replaceAll('\\', '/')
    const rel = `${prefix}${cleanRel}`
    if (
      isSensitiveWorkspaceSecretPath(rel) ||
      (isExternalReadonly && hasSensitiveExternalRelativePath(rel))
    ) {
      skippedSensitive += 1
      continue
    }
    for (const m of file.matches) {
      const content =
        m.lineContent.length > MAX_GREP_LINE_CHARS
          ? `${m.lineContent.slice(0, MAX_GREP_LINE_CHARS)}…`
          : m.lineContent
      lines.push(`${rel}:${m.line}:${m.column}: ${content}`)
    }
  }
  const secretNote =
    skippedSensitive > 0 && ctx.actsForOwner !== false
      ? `\n(skipped ${skippedSensitive} sensitive credential file(s))`
      : ''
  if (lines.length === 0) {
    return { text: `No matches found for "${rawPattern}".${secretNote}`, isError: false }
  }
  const tail = result.truncated ? `\n… (results truncated at ${maxResults} matches)` : ''
  return { text: `${lines.join('\n')}${tail}${secretNote}`, isError: false }
}
