// EDR-safe `@orca/process-host` shell runner with sealed env (never exposes BYOK API keys/tokens).
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { decodeWindowsShellOutput } from '../windows/windows-shell-output-decoding'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { parseSafeGovernedCliCommandArgv } from './pelago-direct-bot-report-command'
import { commandInvokesGh } from './pelago-direct-gh-read'
import { parseSafeLocalGitCommitCommandSteps } from './pelago-direct-git-commit-command'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { resolveSandboxedDirPath } from './pelago-direct-path-sandbox'
import { inspectReadOnlyGitRepoSync } from './pelago-direct-readonly-git-repo'
import {
  buildSafeReadOnlyGitArgv,
  parseStrictReadOnlyGitCommand
} from './pelago-direct-readonly-shell'
import {
  compressPostScrubShellOutput,
  recordRtkCompressionToFinopsLedger,
  type RtkCompressionMetrics,
  type RtkFinopsRecorderTarget
} from './pelago-direct-rtk-output-filter'
import {
  BLOCKED_SECRET_ENV_NAMES,
  buildSealedDirectShellEnv,
  dedupeWin32EnvKeys,
  DIRECT_SHELL_DENIED_USER_DATA_PATH,
  isBlockedSecretEnvName,
  matchesActiveSecret
} from './pelago-direct-shell-env'
import {
  injectPipelineSnapshotToolPaths,
  resolveTrustedSystemGitProgram,
  runDirectGitCommitSteps,
  stripLeadingUtf8ContinuationBytes,
  type DirectShellResult
} from './pelago-direct-shell-helpers'

export {
  BLOCKED_SECRET_ENV_NAMES,
  buildSealedDirectShellEnv,
  dedupeWin32EnvKeys,
  DIRECT_SHELL_DENIED_USER_DATA_PATH,
  isBlockedSecretEnvName,
  matchesActiveSecret
}
export type { DirectShellResult } from './pelago-direct-shell-helpers'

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
  readonlyAllowedDirs?: readonly string[]
  writableAllowedDirs?: readonly string[]
  subordinateHomes?: readonly string[]
  actsForOwner?: boolean
  rtkOutputCompression?: boolean
  rtkFinopsLedger?: RtkFinopsRecorderTarget | null
  botId?: string
  onRtkSavingsRecorded?: (metrics: RtkCompressionMetrics) => void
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
  if (!directCli) {
    await injectPipelineSnapshotToolPaths(dirPath, env)
  }
  const directGitSteps = directCli ? null : parseSafeLocalGitCommitCommandSteps(command)
  if (directGitSteps && directGitSteps.length > 0) {
    return runDirectGitCommitSteps({
      directGitSteps,
      dirPath,
      env,
      timeoutMs,
      maxCaptureBytes: DIRECT_SHELL_MAX_CAPTURE_BYTES,
      secrets,
      signal: args.signal
    })
  }
  if (commandInvokesGh(command)) {
    env.GH_PAGER = 'cat'
    env.PAGER = 'cat'
    env.GH_PROMPT_DISABLED = '1'
  }
  const gitScope = {
    launchDirectory: args.launchDirectory,
    readonlyAllowedDirs: args.readonlyAllowedDirs,
    writableAllowedDirs: args.writableAllowedDirs,
    subordinateHomes: args.subordinateHomes,
    actsForOwner: args.actsForOwner,
    cwd: args.cwd
  }
  const parsedReadOnlyGit = directCli
    ? null
    : parseStrictReadOnlyGitCommand(command, { ...gitScope, skipRepoConfigCheck: true })
  let safeReadOnlyGitArgs: string[] | null = null
  if (parsedReadOnlyGit) {
    let resolvedTargetDir: string | undefined
    if (parsedReadOnlyGit.targetDir) {
      resolvedTargetDir = (
        await resolveSandboxedDirPath(args.launchDirectory, parsedReadOnlyGit.targetDir, gitScope)
      ).dirPath
    }
    const inspectDir = resolvedTargetDir ?? dirPath
    const inspectRoot = parsedReadOnlyGit.matchedRoot ?? args.launchDirectory
    const inspectRoots = parsedReadOnlyGit.allowedRoots ?? [args.launchDirectory]
    const repoInfo = inspectReadOnlyGitRepoSync(inspectDir, inspectRoot, inspectRoots, {
      isExplicitC: Boolean(resolvedTargetDir)
    })
    if (!repoInfo.gitBoundarySafe || repoInfo.hasInclude) {
      throw new Error('Refusing read-only Git command on a repository with unsafe .git boundary or include directives.')
    }
    if (
      parsedReadOnlyGit.sub === 'remote' &&
      parsedReadOnlyGit.rest.length > 0 &&
      (!repoInfo.hasCheckedConfig || repoInfo.hasRemoteCredentials)
    ) {
      throw new Error('Refusing verbose git remote output because remote URLs may contain credentials.')
    }
    safeReadOnlyGitArgs = buildSafeReadOnlyGitArgv(command, {
      ...gitScope,
      ...(resolvedTargetDir ? { resolvedTargetDir } : {}),
      disableFilters: repoInfo.filterNames
    })
  }
  const invocation = directCli
    ? directCli
    : safeReadOnlyGitArgs
      ? { program: await resolveTrustedSystemGitProgram(env), args: safeReadOnlyGitArgs, env }
      : { ...(await resolveShellInvocation(command)), env }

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
  const scrubbedStdout = scrubDirectToolText(stdoutRaw, secrets)
  const scrubbedStderr = scrubDirectToolText(stderrRaw, secrets)
  // Tension B invariant: RTK output compression runs strictly AFTER policy, safe git argv, and DLP secret scrubbing.
  const filtered = compressPostScrubShellOutput({
    originalCommand: command,
    stdout: scrubbedStdout,
    stderr: scrubbedStderr,
    enabled: args.rtkOutputCompression === true
  })
  const stdout = filtered.stdout
  const stderr = filtered.stderr
  if (filtered.metrics.applied) {
    recordRtkCompressionToFinopsLedger(args.rtkFinopsLedger, filtered.metrics, {
      sessionId: args.sessionId,
      botId: args.botId
    })
    args.onRtkSavingsRecorded?.(filtered.metrics)
  }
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
  if (filtered.metrics.applied) {
    sections.push(
      `[rtk_savings family=${filtered.metrics.family} saved_tokens=${filtered.metrics.savedTokens} savings_pct=${filtered.metrics.savingsPercent}%]`
    )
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
    isError,
    ...(filtered.metrics.applied ? { rtkCompression: filtered.metrics } : {})
  }
}
