// Zero-Electron sandboxed `workspace.exec` RPC method for desktop main, `orcad`, and runtime RPC.
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import {
  WORKSPACE_EXEC_MAX_TIMEOUT_MS,
  WORKSPACE_EXEC_METHOD_NAME,
  WORKSPACE_EXEC_MIN_TIMEOUT_MS,
  WorkspaceExecParams,
  type WorkspaceExecResult
} from '../../../../../shared/rpc-contract/workspaces/workspace-exec-params'
import { resolveSandboxedDirPath } from '../../../../pelago-direct/pelago-direct-path-sandbox'
import {
  buildSealedDirectShellEnv,
  scrubWorkspaceExecOutput
} from '../../../../pelago-direct/pelago-direct-shell-env'
import { decodeWindowsShellOutput } from '../../../../windows/windows-shell-output-decoding'
import { windowsFsPath } from '../../../../wsl/filesystem/wsl-unc-drive-fs-path'
import { defineMethod, type RpcAnyMethodDeclaration } from '../../core'
import { assertHostDesktopOwner } from '../bots-caller-gates'

const DEFAULT_EXEC_TIMEOUT_MS = 30_000
const MAX_EXEC_CAPTURE_BYTES = 512 * 1024
let cachedShellProgram: string | null = null

async function fileExistsAsync(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function resolveWorkspaceShellInvocation(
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

function stripLeadingUtf8Cont(buf: Buffer, truncated: boolean): Buffer {
  if (!truncated || buf.byteLength === 0) {
    return buf
  }
  let skip = 0
  while (skip < 3 && skip < buf.byteLength && (buf[skip]! & 0xc0) === 0x80) {
    skip += 1
  }
  return skip > 0 ? buf.subarray(skip) : buf
}

export const WORKSPACE_EXEC_METHOD = defineMethod({
  name: WORKSPACE_EXEC_METHOD_NAME,
  permission: 'workspace',
  params: WorkspaceExecParams,
  handler: async (params, context): Promise<WorkspaceExecResult> => {
    assertHostDesktopOwner(
      context,
      'Only the desktop owner or an authenticated headless runtime host can execute workspace commands.'
    )
    const { runtime, signal, connectionId } = context
    const command = params.command.trim()
    if (!command) {
      throw new Error('Shell command must be non-empty.')
    }
    const target = await runtime.resolveRuntimeFileTarget(params.worktree)
    const { dirPath } = await resolveSandboxedDirPath(target.worktree.path, params.cwd)
    const rawTimeout = params.timeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS
    const timeoutMs = Math.max(
      WORKSPACE_EXEC_MIN_TIMEOUT_MS,
      Math.min(Number.isFinite(rawTimeout) ? Math.floor(rawTimeout) : DEFAULT_EXEC_TIMEOUT_MS, WORKSPACE_EXEC_MAX_TIMEOUT_MS)
    )
    const sessionId = connectionId ? `rpc-${connectionId}` : `rpc-ws-${target.worktree.id}`
    const env = await buildSealedDirectShellEnv({ sessionId })
    const invocation = await resolveWorkspaceShellInvocation(command)
    const res = await runProcess(
      {
        program: invocation.program,
        args: invocation.args,
        cwd: windowsFsPath(dirPath),
        env,
        timeoutMs,
        maxOutputBytes: MAX_EXEC_CAPTURE_BYTES,
        captureStdoutAsBytes: true,
        captureStderrAsBytes: true,
        detached: process.platform !== 'win32',
        terminationBarrier: true,
        signal
      },
      'tail'
    )
    const truncated = Boolean(res.outputTruncated)
    const stdoutRaw = res.stdoutBytes
      ? decodeWindowsShellOutput(stripLeadingUtf8Cont(res.stdoutBytes, truncated))
      : res.stdout
    const stderrRaw = res.stderrBytes
      ? decodeWindowsShellOutput(stripLeadingUtf8Cont(res.stderrBytes, truncated))
      : res.stderr
    const stdout = scrubWorkspaceExecOutput(stdoutRaw)
    const stderr = scrubWorkspaceExecOutput(stderrRaw)
    const sections: string[] = []
    if (res.timedOut) { sections.push(`[Timed out after ${timeoutMs}ms]`) }
    if (stdout.trim()) { sections.push(stdout.trimEnd()) }
    if (stderr.trim()) { sections.push(`[stderr]\n${stderr.trimEnd()}`) }
    if (truncated) { sections.push('[Note: process output exceeded capture limit; tail shown.]') }
    sections.push(`exit_code=${res.code === null ? 'null' : String(res.code)}${res.signal ? ` signal=${res.signal}` : ''}`)
    return {
      exitCode: res.code,
      signal: res.signal,
      timedOut: res.timedOut,
      outputTruncated: truncated,
      stdout,
      stderr,
      combinedText: sections.join('\n'),
      isError: res.timedOut || res.code !== 0 || Boolean(signal?.aborted)
    }
  }
})

export const WORKSPACE_EXEC_METHODS = [WORKSPACE_EXEC_METHOD] as const
export const WORKSPACE_EXEC_METHOD_SPECS = WORKSPACE_EXEC_METHODS

export function registerWorkspaceExecMethods(
  target: RpcAnyMethodDeclaration[]
): readonly RpcAnyMethodDeclaration[] {
  target.push(...WORKSPACE_EXEC_METHODS)
  return WORKSPACE_EXEC_METHODS
}
