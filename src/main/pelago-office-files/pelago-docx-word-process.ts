// Hidden child_process spawn, clean Windows env, and private temp-dir helpers for Word page counting.
import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, win32 } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'

const MAX_CAPTURE_BYTES = 128 * 1024
const TEMP_RM_RETRY_DELAYS_MS = [50, 150, 350] as const

export const WORD_POWERSHELL_ARGS = [
  '-NoProfile',
  '-NonInteractive',
  '-ExecutionPolicy',
  'Bypass',
  '-Command',
  '-'
] as const

const CLEAN_WINDOWS_ENV_KEYS = new Set([
  'systemroot', 'systemdrive', 'windir', 'comspec', 'path', 'pathext',
  'temp', 'tmp', 'userprofile', 'homedrive', 'homepath', 'appdata',
  'localappdata', 'programdata', 'programfiles', 'programfiles(x86)',
  'commonprogramfiles', 'commonprogramfiles(x86)', 'computername',
  'username', 'userdomain', 'number_of_processors', 'processor_architecture',
  'os', 'sessionname'
])

export type WordProcessSpawnRequest = {
  executable: string
  args: readonly string[]
  stdinText?: string
  env: Readonly<Record<string, string>>
  windowsHide: true
  timeoutMs: number
  signal?: AbortSignal
  onStdoutLine?: (line: string) => void
}

export type WordProcessSpawnResult = {
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  aborted: boolean
}

/** Resolves Pelago's private temp directory for disposable `.docx` copies opened by Word. */
export function resolveWordTempBaseDir(overrideBaseDir?: string): string {
  if (overrideBaseDir?.trim()) {
    return resolve(overrideBaseDir.trim())
  }
  if (hasAppEnvironment()) {
    try {
      const userData = getAppEnvironment().getPath('userData')
      if (userData?.trim()) {
        return join(userData, 'pelago-word-page-count')
      }
    } catch {
      // Fall back to OS temp directory when userData is unavailable.
    }
  }
  const uidSuffix = typeof process.getuid === 'function' ? `-${process.getuid()}` : ''
  return join(tmpdir(), `pelago-word-page-count${uidSuffix}`)
}

/** Builds a System32 executable path without relying on PATH lookup. */
export function buildSystem32ExePath(
  systemRoot: string | undefined,
  ...segments: string[]
): string {
  const root = systemRoot?.trim() || 'C:\\Windows'
  return win32.join(root, 'System32', ...segments)
}

/** Builds an allowlisted Windows system environment so Pelago API keys/tokens never reach PowerShell or Word. */
export function buildCleanWindowsWordEnv(
  baseEnv: Readonly<Record<string, string | undefined>>,
  extra: Readonly<Record<string, string>>
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value !== undefined && CLEAN_WINDOWS_ENV_KEYS.has(key.toLowerCase())) {
      env[key] = value
    }
  }
  return { ...env, ...extra }
}

/** Default hidden `child_process.spawn` runner with incremental stdout line streaming and hard timeout. */
export function spawnWordProcessDefault(
  req: WordProcessSpawnRequest
): Promise<WordProcessSpawnResult> {
  return new Promise((resolveResult) => {
    let stdout = ''
    let stderr = ''
    let pendingLine = ''
    let timedOut = false
    let aborted = false
    let settled = false
    let postKillTimer: NodeJS.Timeout | undefined

    const finish = (exitCode: number | null): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timeoutTimer)
      if (postKillTimer) {
        clearTimeout(postKillTimer)
      }
      req.signal?.removeEventListener('abort', onAbort)
      if (pendingLine.length > 0) {
        req.onStdoutLine?.(pendingLine)
        pendingLine = ''
      }
      resolveResult({ exitCode, stdout, stderr, timedOut, aborted })
    }

    let child: ReturnType<typeof spawn>
    try {
      child = spawn(req.executable, [...req.args], {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: req.env,
        windowsHide: true,
        shell: false
      })
    } catch (error) {
      stderr = error instanceof Error ? error.message : String(error)
      finish(null)
      return
    }

    const terminate = (): void => {
      try {
        child.kill()
      } catch {
        // Ignore if child already exited.
      }
      postKillTimer = setTimeout(() => finish(null), 1_500)
      postKillTimer.unref()
    }

    const onAbort = (): void => {
      aborted = true
      terminate()
    }

    const timeoutTimer = setTimeout(() => {
      timedOut = true
      terminate()
    }, req.timeoutMs)
    timeoutTimer.unref()

    if (req.signal?.aborted) {
      onAbort()
    } else {
      req.signal?.addEventListener('abort', onAbort, { once: true })
    }

    child.stdout?.on('data', (chunk: Buffer | string) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      if (Buffer.byteLength(stdout, 'utf8') < MAX_CAPTURE_BYTES) {
        stdout += text
      }
      pendingLine += text
      let nl = pendingLine.indexOf('\n')
      while (nl !== -1) {
        const line = pendingLine.slice(0, nl).replace(/\r$/, '')
        pendingLine = pendingLine.slice(nl + 1)
        req.onStdoutLine?.(line)
        nl = pendingLine.indexOf('\n')
      }
    })

    child.stderr?.on('data', (chunk: Buffer | string) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      if (Buffer.byteLength(stderr, 'utf8') < MAX_CAPTURE_BYTES) {
        stderr += text
      }
    })

    child.on('error', (err) => {
      stderr = stderr ? `${stderr}\n${err.message}` : err.message
      finish(null)
    })
    child.on('close', (code) => finish(code))

    if (child.stdin) {
      child.stdin.on('error', () => undefined)
      if (req.stdinText !== undefined) {
        child.stdin.write(req.stdinText, 'utf8')
      }
      child.stdin.end()
    }
  })
}

export async function removeTempRunDirBestEffort(runDir: string): Promise<void> {
  for (let i = 0; i <= TEMP_RM_RETRY_DELAYS_MS.length; i += 1) {
    try {
      await rm(runDir, { recursive: true, force: true })
      return
    } catch {
      const delay = TEMP_RM_RETRY_DELAYS_MS[i]
      if (delay === undefined) {
        return
      }
      await new Promise((r) => setTimeout(r, delay))
    }
  }
}
