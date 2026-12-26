import { stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import { runProcess } from '@orca/process-host'

export const WINDOWS_SSH_PROBE_TIMEOUT_MS = 3_000

const WINDOWS_SLOW_OPENSSH_7_PATTERN = /\bOpenSSH(?:_for_Windows)?_7\.\d+/i
const OPENSSH_VERSION_PATTERN = /\bOpenSSH(?:_for_Windows)?_\d+\.\d+/i
const NO_AGENT_IDENTITIES_PATTERN = /the agent has no identities/i

export type WindowsSshCommandResult = {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

export type WindowsSystemSshProbe = {
  /** Combined stderr/stdout of `System32\OpenSSH\ssh.exe -V`. */
  versionOutput: string
  /** True when Windows OpenSSH `ssh-add -l` holds managed keys or could not be safely ruled out. */
  agentHasKeys: boolean
  /** Candidate Git for Windows `ssh.exe` path when present on disk. */
  gitSshPath: string | null
  /** Optional version output of `gitSshPath -V`; prevents switching to another 7.x or broken binary. */
  gitSshVersionOutput?: string | null
  /** System32 OpenSSH `ssh.exe` path. */
  systemSshPath: string
}

export type WindowsSystemSshProbeDeps = {
  env?: NodeJS.ProcessEnv
  isFile?: (filePath: string) => Promise<boolean>
  runCommand?: (
    program: string,
    args: readonly string[],
    timeoutMs: number
  ) => Promise<WindowsSshCommandResult>
}

/** True when `ssh -V` reports the legacy Windows OpenSSH 7.x series (e.g. 7.7p1) known for ~10s connection stalls. */
export function isSlowWindowsOpenSshVersion(versionOutput: string): boolean {
  return WINDOWS_SLOW_OPENSSH_7_PATTERN.test(versionOutput)
}

/**
 * Interprets Windows `ssh-add -l` exit status safely:
 * - exit 0 with keys listed -> true (keep System32 so Windows ssh-agent keys stay reachable)
 * - exit 1 ("no identities") or exit 2 ("cannot connect to agent") -> false
 * - timeout or unexpected error -> fail-safe true (never break an active agent)
 */
export function parseWindowsSshAddHasKeys(result: WindowsSshCommandResult): boolean {
  if (result.timedOut) {
    return true
  }
  if (result.code === 0) {
    const combined = `${result.stdout}\n${result.stderr}`
    return !NO_AGENT_IDENTITIES_PATTERN.test(combined) && combined.trim().length > 0
  }
  if (result.code === 1 || result.code === 2) {
    return false
  }
  return true
}

/**
 * Pure selector for Windows system SSH binary:
 * switches from legacy OpenSSH 7.x in System32 to Git for Windows' newer `ssh.exe`
 * ONLY when System32 is 7.x, Windows `ssh-agent` holds no keys, and a working newer Git `ssh.exe` is available.
 */
export function selectWindowsSystemSsh(probe: WindowsSystemSshProbe): string {
  if (!probe.gitSshPath || probe.agentHasKeys) {
    return probe.systemSshPath
  }
  if (!isSlowWindowsOpenSshVersion(probe.versionOutput)) {
    return probe.systemSshPath
  }
  if (probe.gitSshVersionOutput !== undefined) {
    const gitVersion = probe.gitSshVersionOutput ?? ''
    if (!OPENSSH_VERSION_PATTERN.test(gitVersion) || isSlowWindowsOpenSshVersion(gitVersion)) {
      return probe.systemSshPath
    }
  }
  return probe.gitSshPath
}

function normalizeWindowsPathKey(filePath: string): string {
  return win32.normalize(filePath).toLowerCase()
}

/** Derives `<gitRoot>\usr\bin\ssh.exe` from a Git executable or Git directory entry. */
export function deriveGitSshFromGitPath(gitBinaryOrDir: string): string | null {
  const cleaned = gitBinaryOrDir.trim().replace(/^"|"$/g, '')
  if (!cleaned) {
    return null
  }
  const normalized = win32.normalize(cleaned).replace(/\\+$/, '')
  if (!normalized) {
    return null
  }
  const lower = normalized.toLowerCase()
  const suffixes = [
    '\\mingw64\\bin\\git.exe',
    '\\mingw32\\bin\\git.exe',
    '\\usr\\bin\\git.exe',
    '\\cmd\\git.exe',
    '\\bin\\git.exe',
    '\\mingw64\\bin',
    '\\mingw32\\bin',
    '\\usr\\bin',
    '\\cmd',
    '\\bin'
  ]
  for (const suffix of suffixes) {
    if (lower.endsWith(suffix)) {
      const root = normalized.slice(0, normalized.length - suffix.length)
      if (root && /\\git(?:\\current)?$/i.test(root)) {
        return win32.join(root, 'usr', 'bin', 'ssh.exe')
      }
      if (suffix.endsWith('git.exe') && root) {
        return win32.join(root, 'usr', 'bin', 'ssh.exe')
      }
    }
  }
  return null
}

function collectStandardGitSshCandidates(env: NodeJS.ProcessEnv): string[] {
  const candidates: string[] = []
  const roots = [
    env.ProgramW6432,
    env.ProgramFiles,
    env['ProgramFiles(x86)'],
    env.LOCALAPPDATA ? win32.join(env.LOCALAPPDATA, 'Programs') : undefined
  ]
  for (const root of roots) {
    if (root) {
      candidates.push(win32.join(root, 'Git', 'usr', 'bin', 'ssh.exe'))
    }
  }
  if (env.USERPROFILE) {
    candidates.push(win32.join(env.USERPROFILE, 'scoop', 'apps', 'git', 'current', 'usr', 'bin', 'ssh.exe'))
  }
  const pathValue = env.PATH ?? env.Path
  if (pathValue) {
    for (const entry of pathValue.split(';')) {
      const derived = deriveGitSshFromGitPath(entry)
      if (derived) {
        candidates.push(derived)
      }
    }
  }
  return candidates
}

async function defaultIsFile(filePath: string): Promise<boolean> {
  try {
    return (await stat(filePath)).isFile()
  } catch {
    return false
  }
}

async function defaultRunCommand(
  program: string,
  args: readonly string[],
  timeoutMs: number
): Promise<WindowsSshCommandResult> {
  try {
    const result = await runProcess({
      program,
      args: [...args],
      timeoutMs
    })
    return {
      code: result.code,
      stdout: result.stdout,
      stderr: result.stderr,
      timedOut: result.timedOut
    }
  } catch {
    return { code: -1, stdout: '', stderr: '', timedOut: false }
  }
}

async function findGitWindowsSshCandidate(
  systemSshPath: string,
  env: NodeJS.ProcessEnv,
  isFile: (filePath: string) => Promise<boolean>,
  runCommand: (
    program: string,
    args: readonly string[],
    timeoutMs: number
  ) => Promise<WindowsSshCommandResult>
): Promise<string | null> {
  const systemKey = normalizeWindowsPathKey(systemSshPath)
  const seen = new Set<string>([systemKey])
  const tryCandidate = async (candidate: string): Promise<string | null> => {
    const key = normalizeWindowsPathKey(candidate)
    if (seen.has(key)) {
      return null
    }
    seen.add(key)
    return (await isFile(candidate)) ? candidate : null
  }

  for (const candidate of collectStandardGitSshCandidates(env)) {
    const hit = await tryCandidate(candidate)
    if (hit) {
      return hit
    }
  }

  // Fallback: locate custom Git install locations via `where.exe git`.
  const whereResult = await runCommand('where.exe', ['git'], WINDOWS_SSH_PROBE_TIMEOUT_MS)
  if (!whereResult.timedOut && whereResult.code === 0) {
    for (const line of whereResult.stdout.split(/\r?\n/)) {
      const derived = deriveGitSshFromGitPath(line)
      if (!derived) {
        continue
      }
      const hit = await tryCandidate(derived)
      if (hit) {
        return hit
      }
    }
  }
  return null
}

/**
 * Probes Windows System32 OpenSSH asynchronously with bounded timeouts to bypass the ~10s OpenSSH 7.7p1 stall
 * without ever blocking the main event loop or breaking active Windows ssh-agent users.
 */
export async function probeWindowsSystemSsh(
  systemSshPath: string,
  deps: WindowsSystemSshProbeDeps = {}
): Promise<WindowsSystemSshProbe> {
  const env = deps.env ?? process.env
  const isFile = deps.isFile ?? defaultIsFile
  const runCommand = deps.runCommand ?? defaultRunCommand

  const versionResult = await runCommand(systemSshPath, ['-V'], WINDOWS_SSH_PROBE_TIMEOUT_MS)
  const versionOutput = versionResult.timedOut
    ? ''
    : `${versionResult.stderr}\n${versionResult.stdout}`.trim()

  if (!isSlowWindowsOpenSshVersion(versionOutput)) {
    return { versionOutput, agentHasKeys: false, gitSshPath: null, systemSshPath }
  }

  const gitSshPath = await findGitWindowsSshCandidate(systemSshPath, env, isFile, runCommand)
  if (!gitSshPath) {
    return { versionOutput, agentHasKeys: false, gitSshPath: null, systemSshPath }
  }

  const siblingSshAdd = win32.join(win32.dirname(systemSshPath), 'ssh-add.exe')
  const sshAddProgram = (await isFile(siblingSshAdd)) ? siblingSshAdd : 'ssh-add.exe'

  const [agentResult, gitVersionResult] = await Promise.all([
    runCommand(sshAddProgram, ['-l'], WINDOWS_SSH_PROBE_TIMEOUT_MS),
    runCommand(gitSshPath, ['-V'], WINDOWS_SSH_PROBE_TIMEOUT_MS)
  ])
  const agentHasKeys = parseWindowsSshAddHasKeys(agentResult)
  const gitSshVersionOutput = gitVersionResult.timedOut
    ? ''
    : `${gitVersionResult.stderr}\n${gitVersionResult.stdout}`.trim()

  return {
    versionOutput,
    agentHasKeys,
    gitSshPath,
    gitSshVersionOutput,
    systemSshPath
  }
}
