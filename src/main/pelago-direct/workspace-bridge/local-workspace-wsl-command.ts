// WSL execution path for LocalWorkspaceBridge.runCommand (preserves DLP + post-scrub RTK + FinOps ledger).
import { parseWslUncPath } from '../../../shared/file-access/wsl-paths'
import { runWslProcess } from '../../wsl/execution/wsl-runner'
import { scrubDirectToolText } from '../pelago-direct-output-sanitizer'
import { resolveSandboxedDirPath } from '../pelago-direct-path-sandbox'
import { applyPostScrubRtkFilterAndRecord } from '../pelago-direct-rtk-output-filter'
import {
  DIRECT_SHELL_DEFAULT_TIMEOUT_MS,
  DIRECT_SHELL_MAX_TIMEOUT_MS
} from '../pelago-direct-shell-runner'
import type { DirectBridgeRunCommandArgs } from './direct-workspace-bridge'

export async function runLocalWslDirectCommand(
  rootPath: string,
  wslTarget: NonNullable<ReturnType<typeof parseWslUncPath>>,
  args: DirectBridgeRunCommandArgs
) {
  const { dirPath } = await resolveSandboxedDirPath(rootPath, args.cwd)
  const guestDir = parseWslUncPath(dirPath) ?? wslTarget
  const rawTimeout = args.timeoutMs ?? DIRECT_SHELL_DEFAULT_TIMEOUT_MS
  const timeoutMs = Math.max(
    500,
    Math.min(
      Number.isFinite(rawTimeout) ? Math.floor(rawTimeout) : DIRECT_SHELL_DEFAULT_TIMEOUT_MS,
      DIRECT_SHELL_MAX_TIMEOUT_MS
    )
  )
  const res = await runWslProcess({
    distro: guestDir.distro,
    loginPath: 'preferred',
    cwd: guestDir.linuxPath,
    script: args.command,
    timeoutMs,
    maxOutputBytes: 512 * 1024,
    signal: args.signal
  })
  const secrets = args.vaultSecrets ?? []
  const scrubbedStdout = scrubDirectToolText(res.stdout, secrets)
  const scrubbedStderr = scrubDirectToolText(res.stderr, secrets)
  // Tension B invariant: post-policy & post-DLP RTK compression + FinOps recording on WSL branch too.
  const filtered = applyPostScrubRtkFilterAndRecord({
    originalCommand: args.command,
    scrubbedStdout,
    scrubbedStderr,
    enabled: args.rtkOutputCompression === true,
    ledger: args.rtkFinopsLedger,
    sessionId: args.sessionId,
    botId: args.botId
  })
  const stdout = filtered.stdout
  const stderr = filtered.stderr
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
  if (res.outputTruncated) {
    sections.push('[Note: process output exceeded capture limit; tail shown.]')
  }
  if (filtered.footerLine) {
    sections.push(filtered.footerLine)
  }
  sections.push(`exit_code=${res.code === null ? 'null' : String(res.code)}`)
  return {
    exitCode: res.code,
    signal: null,
    timedOut: res.timedOut,
    outputTruncated: Boolean(res.outputTruncated),
    stdout,
    stderr,
    combinedText: sections.join('\n'),
    isError: res.timedOut || res.code !== 0 || Boolean(args.signal?.aborted),
    ...(filtered.metrics.applied ? { rtkCompression: filtered.metrics } : {})
  }
}
