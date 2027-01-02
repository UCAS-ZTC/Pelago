// Direct no-shell execution of validated read-only Git steps with `GIT_OPTIONAL_LOCKS=0`.
import { runProcess } from '@orca/process-host'
import {
  registeredProjectFolders,
  type RegisteredProjectScope
} from '../bots/pelago-registered-project-filter'
import { decodeWindowsShellOutput } from '../windows/windows-shell-output-decoding'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { isWritableShellWorkingDir } from './pelago-direct-ordinary-work'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { resolveSandboxedDirPath } from './pelago-direct-path-sandbox'
import { resolveSafeDirectReadOnlyGitArgs } from './pelago-direct-readonly-git-inspect'
import { parseStrictReadOnlyGitCommand } from './pelago-direct-readonly-shell'
import {
  parseRegisteredProjectReadOnlyGitChain,
  type StrictGitChainSep
} from './pelago-direct-registered-git'
import {
  resolveTrustedSystemGitProgram,
  stripLeadingUtf8ContinuationBytes,
  type DirectShellResult
} from './pelago-direct-shell-helpers'

export type DirectReadOnlyGitStep = {
  args: string[]
  stepCwd: string
  sepBefore: StrictGitChainSep
}

export type SafeDirectReadOnlyGitStepsResolution =
  | { kind: 'steps'; steps: DirectReadOnlyGitStep[] }
  | { kind: 'refused'; reason: string }

/** The folder a command starts in: the employee's own, or a shared one it may write in, by the check that judges
 *  `cd <folder>; ...`. The sandbox then resolves it without following a link, as it does for the file tools. */
export async function resolveShellFolder(
  cwd: string | undefined,
  scope: RegisteredProjectScope & { launchDirectory: string },
  readonlyAllowedDirs?: readonly string[]
): Promise<string> {
  const isShared = cwd !== undefined && isWritableShellWorkingDir(cwd, scope)
  const { dirPath } = await resolveSandboxedDirPath(scope.launchDirectory, cwd, {
    readonlyAllowedDirs,
    writableAllowedDirs: isShared ? scope.writableAllowedDirs : undefined
  })
  return dirPath
}

/** Resolves shell `cwd`, permitting registered project roots ONLY for validated read-only Git commands. */
export async function resolveDirectShellWorkingDir(
  command: string,
  gitScope: RegisteredProjectScope & { launchDirectory: string; cwd?: string }
): Promise<string> {
  const regDirs = registeredProjectFolders(gitScope)
  const allowRegisteredGitCwd =
    Boolean(gitScope.cwd && regDirs.length > 0) &&
    (parseStrictReadOnlyGitCommand(command, { ...gitScope, skipRepoConfigCheck: true }) !== null ||
      parseRegisteredProjectReadOnlyGitChain(command, gitScope, { skipRepoConfigCheck: true }) !== null)
  return resolveShellFolder(gitScope.cwd, gitScope, allowRegisteredGitCwd ? regDirs : undefined)
}

/** Resolves single OR chained (`cd &&`, `;`, `&&`) read-only Git commands into hardened direct git steps. */
export async function resolveSafeDirectReadOnlyGitSteps(
  command: string,
  dirPath: string,
  gitScope: RegisteredProjectScope & { launchDirectory: string; cwd?: string }
): Promise<SafeDirectReadOnlyGitStepsResolution | null> {
  const single = await resolveSafeDirectReadOnlyGitArgs(command, dirPath, gitScope)
  if (single) {
    return single.kind === 'refused'
      ? single
      : { kind: 'steps', steps: [{ args: single.args, stepCwd: dirPath, sepBefore: null }] }
  }
  const chain = parseRegisteredProjectReadOnlyGitChain(command, gitScope, {
    skipRepoConfigCheck: true
  })
  if (!chain) {
    return null
  }
  const regDirs = registeredProjectFolders(gitScope)
  const dirOpts =
    regDirs.length > 0
      ? { ...gitScope, readonlyAllowedDirs: [...(gitScope.readonlyAllowedDirs ?? []), ...regDirs] }
      : gitScope
  const steps: DirectReadOnlyGitStep[] = []
  for (const step of chain.steps) {
    const verifiedDir = await resolveSandboxedDirPath(
      gitScope.launchDirectory,
      step.effectiveTarget,
      dirOpts
    )
    const resolved = await resolveSafeDirectReadOnlyGitArgs(
      step.part,
      verifiedDir.dirPath,
      { ...gitScope, cwd: verifiedDir.dirPath }
    )
    if (!resolved) {
      return null
    }
    if (resolved.kind === 'refused') {
      return resolved
    }
    steps.push({ args: resolved.args, stepCwd: verifiedDir.dirPath, sepBefore: step.sepBefore })
  }
  return steps.length > 0 ? { kind: 'steps', steps } : null
}

/** Executes hardened read-only Git steps directly (zero shell) with `GIT_OPTIONAL_LOCKS=0`. */
export async function runDirectReadOnlyGitSteps(args: {
  steps: readonly DirectReadOnlyGitStep[]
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
  const gitEnv = { ...args.env, GIT_OPTIONAL_LOCKS: '0' }
  const gitProgram = await resolveTrustedSystemGitProgram(gitEnv)
  for (const step of args.steps) {
    // As in a shell: `a && b; c` leaves out b when a fails, and still runs c.
    if (step.sepBefore === '&&' && lastCode !== 0) {
      continue
    }
    const res = await runProcess(
      {
        program: gitProgram,
        args: step.args,
        cwd: windowsFsPath(step.stepCwd),
        env: gitEnv,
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
    const stepTrunc = Boolean(res.outputTruncated)
    anyTruncated ||= stepTrunc
    const outRaw = res.stdoutBytes
      ? decodeWindowsShellOutput(stripLeadingUtf8ContinuationBytes(res.stdoutBytes, stepTrunc))
      : res.stdout
    const errRaw = res.stderrBytes
      ? decodeWindowsShellOutput(stripLeadingUtf8ContinuationBytes(res.stderrBytes, stepTrunc))
      : res.stderr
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
    lastCode = res.code
    lastSignal = res.signal
    if (res.timedOut) {
      anyTimedOut = true
      combinedSections.push(`[Timed out after ${args.timeoutMs}ms]`)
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

/** Handles refused or multi-step direct read-only Git execution, or returns the single hardened step. */
export async function prepareOrRunDirectReadOnlyGit(args: {
  command: string
  dirPath: string
  gitScope: RegisteredProjectScope & { launchDirectory: string; cwd?: string }
  env: Record<string, string>
  timeoutMs: number
  maxCaptureBytes: number
  secrets: readonly string[]
  signal?: AbortSignal
}): Promise<
  | { kind: 'done'; result: DirectShellResult }
  | { kind: 'single'; step: DirectReadOnlyGitStep }
  | null
> {
  const readOnlyGit = await resolveSafeDirectReadOnlyGitSteps(
    args.command,
    args.dirPath,
    args.gitScope
  )
  if (!readOnlyGit) {
    return null
  }
  if (readOnlyGit.kind === 'refused') {
    return {
      kind: 'done',
      result: {
        exitCode: 1,
        signal: null,
        timedOut: false,
        outputTruncated: false,
        stdout: '',
        stderr: readOnlyGit.reason,
        combinedText: `${readOnlyGit.reason}\nexit_code=1`,
        isError: true
      }
    }
  }
  if (readOnlyGit.steps.length > 1) {
    const result = await runDirectReadOnlyGitSteps({
      steps: readOnlyGit.steps,
      env: args.env,
      timeoutMs: args.timeoutMs,
      maxCaptureBytes: args.maxCaptureBytes,
      secrets: args.secrets,
      signal: args.signal
    })
    return { kind: 'done', result }
  }
  return { kind: 'single', step: readOnlyGit.steps[0]! }
}
