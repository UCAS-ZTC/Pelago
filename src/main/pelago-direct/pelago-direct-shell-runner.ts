// EDR-safe `@orca/process-host` shell runner with sealed env (never exposes BYOK API keys/tokens).
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { decodeWindowsShellOutput } from '../windows/windows-shell-output-decoding'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { parseSafeLocalGitCommitCommandSteps } from './pelago-direct-git-commit-command'
import { parseSafeGovernedCliCommandArgv } from './pelago-direct-bot-report-command'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { resolveSandboxedDirPath } from './pelago-direct-path-sandbox'
import {
  BLOCKED_SECRET_ENV_NAMES,
  buildSealedDirectShellEnv,
  dedupeWin32EnvKeys,
  DIRECT_SHELL_DENIED_USER_DATA_PATH,
  isBlockedSecretEnvName,
  matchesActiveSecret
} from './pelago-direct-shell-env'

export {
  BLOCKED_SECRET_ENV_NAMES,
  buildSealedDirectShellEnv,
  dedupeWin32EnvKeys,
  DIRECT_SHELL_DENIED_USER_DATA_PATH,
  isBlockedSecretEnvName,
  matchesActiveSecret
}

export const DIRECT_SHELL_DEFAULT_TIMEOUT_MS = 30_000
export const DIRECT_SHELL_MAX_TIMEOUT_MS = 300_000
const DIRECT_SHELL_MAX_CAPTURE_BYTES = 512 * 1024

let cachedShellProgram: string | null = null

async function fileExistsAsync(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function resolveShellInvocation(
  command: string
): Promise<{ program: string; args: string[] }> {
  if (process.platform === 'win32') {
    if (!cachedShellProgram) {
      const progFiles = process.env.ProgramFiles ?? 'C:\\Program Files'
      const pwsh7 = join(progFiles, 'PowerShell', '7', 'pwsh.exe')
      const sysRoot = process.env.SystemRoot ?? 'C:\\Windows'
      const winPs = join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      cachedShellProgram = (await fileExistsAsync(pwsh7)) ? pwsh7 : winPs
    }
    // Avoid `-ExecutionPolicy Bypass` and `-EncodedCommand` per Windows EDR guidelines.
    return {
      program: cachedShellProgram,
      args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command]
    }
  }
  if (!cachedShellProgram) {
    cachedShellProgram = (await fileExistsAsync('/bin/sh')) ? '/bin/sh' : 'sh'
  }
  return { program: cachedShellProgram, args: ['-c', command] }
}

function stripLeadingUtf8ContinuationBytes(buf: Buffer, truncated: boolean): Buffer {
  if (!truncated || buf.byteLength === 0) {
    return buf
  }
  let skip = 0
  while (skip < 3 && skip < buf.byteLength && (buf[skip]! & 0xc0) === 0x80) {
    skip += 1
  }
  return skip > 0 ? buf.subarray(skip) : buf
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
}

async function resolveDirectGovernedCliInvocation(
  command: string,
  env: Record<string, string>
): Promise<{ program: string; args: string[]; env: Record<string, string> } | null> {
  const argv = parseSafeGovernedCliCommandArgv(command)
  if (!argv || !hasAppEnvironment()) {
    return null
  }
  const app = getAppEnvironment()
  if (app.isPackaged()) {
    const launcher = env.ORCA_CLI_COMMAND?.trim()
    if (launcher && !/\.(?:cmd|bat)$/i.test(launcher) && (await fileExistsAsync(launcher))) {
      return { program: launcher, args: argv, env }
    }
    return null
  }
  const devCliEntry = join(app.getAppPath(), 'out', 'cli', 'index.js')
  if (await fileExistsAsync(devCliEntry)) {
    const nextEnv: Record<string, string> = { ...env, ELECTRON_RUN_AS_NODE: '1' }
    delete nextEnv.NODE_OPTIONS
    delete nextEnv.NODE_REPL_EXTERNAL_MODULE
    delete nextEnv.NODE_PATH
    return {
      program: process.execPath,
      args: [devCliEntry, ...argv],
      env: nextEnv
    }
  }
  return null
}

export async function runDirectSandboxedShell(args: {
  launchDirectory: string
  sessionId: string
  spawnToken?: string
  botToolsToken?: string
  stripAmbientOrcaAuth?: boolean
  command: string
  cwd?: string
  timeoutMs?: number
  signal?: AbortSignal
  baseEnv?: Readonly<Record<string, string | undefined>>
  vaultSecrets?: readonly string[]
}): Promise<DirectShellResult> {
  const command = args.command.trim()
  if (!command) {
    throw new Error('Shell command must be non-empty.')
  }
  const { dirPath } = await resolveSandboxedDirPath(args.launchDirectory, args.cwd)
  const rawTimeout = args.timeoutMs ?? DIRECT_SHELL_DEFAULT_TIMEOUT_MS
  const timeoutMs = Math.max(
    500,
    Math.min(
      Number.isFinite(rawTimeout) ? Math.floor(rawTimeout) : DIRECT_SHELL_DEFAULT_TIMEOUT_MS,
      DIRECT_SHELL_MAX_TIMEOUT_MS
    )
  )
  const sessionBotToken = args.botToolsToken?.trim() || undefined
  const secrets = sessionBotToken
    ? [...(args.vaultSecrets ?? []), sessionBotToken]
    : (args.vaultSecrets ?? [])
  const stripAuth = args.stripAmbientOrcaAuth === true
  const env = await buildSealedDirectShellEnv({
    sessionId: args.sessionId,
    spawnToken: stripAuth ? undefined : args.spawnToken,
    botToolsToken: stripAuth ? undefined : sessionBotToken,
    baseEnv: args.baseEnv,
    vaultSecrets: secrets
  })
  const directCli =
    !stripAuth && args.spawnToken
      ? await resolveDirectGovernedCliInvocation(command, env)
      : null
  // When running a non-CLI command inside a confined Pelago folder snapshot sandbox, inject read-only source `.venv`/`node_modules` paths safely.
  if (!directCli) {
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
      const { windowsFsPath } = await import('../wsl/filesystem/wsl-unc-drive-fs-path')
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
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && !hasForbiddenJsonKey(parsed)) {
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
                  env[pathKey] = [...extraBins, env[pathKey] ?? ''].filter(Boolean).join(delimiter)
                  env.NODE_PATH = join(srcReal, 'node_modules')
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
  const directGitSteps = directCli ? null : parseSafeLocalGitCommitCommandSteps(command)
  if (directGitSteps && directGitSteps.length > 0) {
    // Execute validated safe local-branch git steps directly (zero shell; works identically on PowerShell 5.1/pwsh/sh).
    const stdoutParts: string[] = []
    const stderrParts: string[] = []
    const combinedSections: string[] = []
    let lastCode: number | null = 0
    let lastSignal: NodeJS.Signals | null = null
    let anyTimedOut = false
    let anyTruncated = false
    for (const gitArgs of directGitSteps) {
      const stepRes = await runProcess(
        {
          program: 'git',
          args: gitArgs,
          cwd: windowsFsPath(dirPath),
          env,
          timeoutMs,
          maxOutputBytes: DIRECT_SHELL_MAX_CAPTURE_BYTES,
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
      const out = scrubDirectToolText(outRaw, secrets)
      const err = scrubDirectToolText(errRaw, secrets)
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
        combinedSections.push(`[Timed out after ${timeoutMs}ms]`)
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
  const invocation = directCli ?? { ...(await resolveShellInvocation(command)), env }

  const res = await runProcess(
    {
      program: invocation.program,
      args: invocation.args,
      cwd: windowsFsPath(dirPath),
      env: invocation.env,
      timeoutMs,
      maxOutputBytes: DIRECT_SHELL_MAX_CAPTURE_BYTES,
      captureStdoutAsBytes: true,
      captureStderrAsBytes: true,
      detached: process.platform !== 'win32',
      terminationBarrier: true,
      signal: args.signal
    },
    'tail'
  )

  const truncated = Boolean(res.outputTruncated)
  const stdoutRaw = res.stdoutBytes
    ? decodeWindowsShellOutput(stripLeadingUtf8ContinuationBytes(res.stdoutBytes, truncated))
    : res.stdout
  const stderrRaw = res.stderrBytes
    ? decodeWindowsShellOutput(stripLeadingUtf8ContinuationBytes(res.stderrBytes, truncated))
    : res.stderr
  const stdout = scrubDirectToolText(stdoutRaw, secrets)
  const stderr = scrubDirectToolText(stderrRaw, secrets)
  const sections: string[] = []
  if (res.timedOut) {
    sections.push(`[Timed out after ${timeoutMs}ms]`)
  }
  if (stdout.trim()) {
    sections.push(stdout.trimEnd())
  }
  if (stderr.trim()) {
    sections.push(`[stderr]\n${stderr.trimEnd()}`)
  }
  if (truncated) {
    sections.push('[Note: process output exceeded capture limit; tail shown.]')
  }
  const statusLine = `exit_code=${res.code === null ? 'null' : String(res.code)}${res.signal ? ` signal=${res.signal}` : ''}`
  sections.push(statusLine)
  const isError = res.timedOut || res.code !== 0 || Boolean(args.signal?.aborted)
  return {
    exitCode: res.code,
    signal: res.signal,
    timedOut: res.timedOut,
    outputTruncated: truncated,
    stdout,
    stderr,
    combinedText: sections.join('\n'),
    isError
  }
}
