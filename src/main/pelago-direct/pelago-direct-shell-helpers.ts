// Pipeline snapshot tool-path injection and direct git-step execution helpers for the Pelago Direct shell runner.
import { access } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { decodeWindowsShellOutput } from '../windows/windows-shell-output-decoding'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import type { RtkCompressionMetrics } from './pelago-direct-rtk-output-filter'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

const UNTRUSTED_PATH_SEGMENT_RE = /(?:^|[\\/])(?:node_modules|\.venv|venv)(?:$|[\\/])/i

async function isAccessibleFile(candidate: string): Promise<boolean> {
  try {
    await access(candidate)
    return true
  } catch {
    return false
  }
}

/** Resolves a trusted host-installed `git` binary path, skipping untrusted project `node_modules`/`.venv` directories. */
export async function resolveTrustedSystemGitProgram(
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<string> {
  const exeName = process.platform === 'win32' ? 'git.exe' : 'git'
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  const rawPath = env[pathKey] ?? process.env[pathKey] ?? ''
  for (const dir of rawPath.split(delimiter).map((d) => d.trim()).filter(Boolean)) {
    if (!isAbsolute(dir) || UNTRUSTED_PATH_SEGMENT_RE.test(dir)) {
      continue
    }
    const candidate = join(dir, exeName)
    if (await isAccessibleFile(candidate)) {
      return candidate
    }
  }
  const fallbacks =
    process.platform === 'win32'
      ? [
          join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'cmd', 'git.exe'),
          join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'git.exe')
        ]
      : ['/usr/bin/git', '/usr/local/bin/git', '/opt/homebrew/bin/git']
  for (const candidate of fallbacks) {
    if (await isAccessibleFile(candidate)) {
      return candidate
    }
  }
  return exeName
}

export type DirectShellResult = {
  exitCode: number | null
  signal: NodeJS.Signals | null
  timedOut: boolean
  outputTruncated: boolean
  stdout: string
  stderr: string
  combinedText: string
  isError: boolean
  rtkCompression?: RtkCompressionMetrics
}

export function stripLeadingUtf8ContinuationBytes(buf: Buffer, truncated: boolean): Buffer {
  if (!truncated || buf.byteLength === 0) {
    return buf
  }
  let skip = 0
  while (skip < 3 && skip < buf.byteLength && (buf[skip]! & 0xc0) === 0x80) {
    skip += 1
  }
  return skip > 0 ? buf.subarray(skip) : buf
}

/** Injects read-only source `.venv`/`node_modules` paths safely when running inside a confined Pelago folder snapshot sandbox. */
export async function injectPipelineSnapshotToolPaths(
  dirPath: string,
  env: Record<string, string>
): Promise<void> {
  try {
    const { lstat, realpath } = await import('node:fs/promises')
    const { delimiter, join, relative, resolve, sep } = await import('node:path')
    const { pelagoPipelineSnapshotsRootReal } = await import(
      '../bots/pelago-pipelines/pelago-pipeline-folder-snapshot'
    )
    const { isInsideRealRoot, readBoundedRegularFile } = await import(
      '../bots/pelago-pipelines/pelago-pipeline-folder-diff'
    )
    const { assertNoSymlinkBetween } = await import('./pelago-direct-path-primitives')
    const { hasForbiddenJsonKey } = await import('../../shared/ztc-events/ztc-json-path-evaluator')
    const snapRootReal = await pelagoPipelineSnapshotsRootReal()
    const dirReal = resolve(await realpath(windowsFsPath(dirPath)))
    if (isInsideRealRoot(snapRootReal, dirReal) && dirReal !== snapRootReal) {
      const segs = relative(snapRootReal, dirReal).split(sep).filter(Boolean)
      const runSeg = segs[0]
      if (runSeg && segs[1] === 'sandbox') {
        const runDir = resolve(snapRootReal, runSeg)
        const sandboxReal = resolve(runDir, 'sandbox')
        const manifestPath = join(runDir, 'manifest.json')
        await assertNoSymlinkBetween(snapRootReal, manifestPath)
        const manifestBuf = await readBoundedRegularFile(manifestPath, 512 * 1024, snapRootReal)
        if (manifestBuf) {
          const parsed: unknown = JSON.parse(manifestBuf.buf.toString('utf8'))
          if (
            parsed &&
            typeof parsed === 'object' &&
            !Array.isArray(parsed) &&
            !hasForbiddenJsonKey(parsed)
          ) {
            const srcRaw = (parsed as { sourceDir?: unknown }).sourceDir
            if (typeof srcRaw === 'string' && srcRaw.trim()) {
              const srcReal = resolve(await realpath(windowsFsPath(srcRaw.trim())))
              const srcStat = await lstat(windowsFsPath(srcReal)).catch(() => null)
              if (
                srcStat &&
                !srcStat.isSymbolicLink() &&
                srcStat.isDirectory() &&
                !isInsideRealRoot(sandboxReal, srcReal) &&
                !isInsideRealRoot(snapRootReal, srcReal)
              ) {
                const extraBins = [
                  join(srcReal, 'node_modules', '.bin'),
                  join(srcReal, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin'),
                  join(srcReal, 'venv', process.platform === 'win32' ? 'Scripts' : 'bin')
                ]
                const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
                // Append untrusted source tool bins AFTER trusted system PATH so system git/node/python always win.
                env[pathKey] = [env[pathKey] ?? '', ...extraBins].filter(Boolean).join(delimiter)
              }
            }
          }
        }
      }
    }
  } catch {
    // Non-fatal: continue with default sealed shell env.
  }
}

/** Executes validated safe local-branch git steps directly (zero shell; works identically on PowerShell 5.1/pwsh/sh). */
export async function runDirectGitCommitSteps(args: {
  directGitSteps: readonly (readonly string[])[]
  dirPath: string
  env: Record<string, string>
  timeoutMs: number
  maxCaptureBytes: number
  secrets: readonly string[]
  signal?: AbortSignal
}): Promise<DirectShellResult> {
  const stdoutParts: string[] = []
  const stderrParts: string[] = []
  const combinedSections: string[] = []
  let lastCode: number | null = 0
  let lastSignal: NodeJS.Signals | null = null
  let anyTimedOut = false
  let anyTruncated = false
  const gitProgram = await resolveTrustedSystemGitProgram(args.env)
  for (const gitArgs of args.directGitSteps) {
    const stepRes = await runProcess(
      {
        program: gitProgram,
        args: [...gitArgs],
        cwd: windowsFsPath(args.dirPath),
        env: args.env,
        timeoutMs: args.timeoutMs,
        maxOutputBytes: args.maxCaptureBytes,
        captureStdoutAsBytes: true,
        captureStderrAsBytes: true,
        detached: process.platform !== 'win32',
        terminationBarrier: true,
        signal: args.signal
      },
      'tail'
    )
    const stepTrunc = Boolean(stepRes.outputTruncated)
    if (stepTrunc) {
      anyTruncated = true
    }
    const outRaw = stepRes.stdoutBytes
      ? decodeWindowsShellOutput(stripLeadingUtf8ContinuationBytes(stepRes.stdoutBytes, stepTrunc))
      : stepRes.stdout
    const errRaw = stepRes.stderrBytes
      ? decodeWindowsShellOutput(stripLeadingUtf8ContinuationBytes(stepRes.stderrBytes, stepTrunc))
      : stepRes.stderr
    const out = scrubDirectToolText(outRaw, args.secrets)
    const err = scrubDirectToolText(errRaw, args.secrets)
    if (out.trim()) {
      stdoutParts.push(out.trimEnd())
      combinedSections.push(out.trimEnd())
    }
    if (err.trim()) {
      stderrParts.push(err.trimEnd())
      combinedSections.push(`[stderr]\n${err.trimEnd()}`)
    }
    lastCode = stepRes.code
    lastSignal = stepRes.signal
    if (stepRes.timedOut) {
      anyTimedOut = true
      combinedSections.push(`[Timed out after ${args.timeoutMs}ms]`)
      break
    }
    if (stepRes.code !== 0) {
      break
    }
  }
  if (anyTruncated) {
    combinedSections.push('[Note: process output exceeded capture limit; tail shown.]')
  }
  combinedSections.push(
    `exit_code=${lastCode === null ? 'null' : String(lastCode)}${lastSignal ? ` signal=${lastSignal}` : ''}`
  )
  const isError = anyTimedOut || lastCode !== 0 || Boolean(args.signal?.aborted)
  return {
    exitCode: lastCode,
    signal: lastSignal,
    timedOut: anyTimedOut,
    outputTruncated: anyTruncated,
    stdout: stdoutParts.join('\n'),
    stderr: stderrParts.join('\n'),
    combinedText: combinedSections.join('\n'),
    isError
  }
}
