// Quoted POSIX command builders & sensitive-file filters for `SshFallbackWorkspaceBridge`.
import { PELAGO_DATA_DIR_GLOBS } from '../../../shared/app-lifecycle/pelago-data-places'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { isSshCommandExitError, isSshExecTimeout } from '../../ssh/remote-exec/remote-exec-command'
import { scrubDirectToolText } from '../pelago-direct-output-sanitizer'
import { PathSandboxError } from '../pelago-direct-path-primitives'
import { isSensitiveWorkspaceSecretPath } from '../pelago-direct-path-sandbox'
import {
  buildSafeReadOnlyGitArgv,
  isStrictReadOnlyShellCommand
} from '../pelago-direct-readonly-shell'
import type { DirectShellResult } from '../pelago-direct-shell-runner'
import type { DirectBridgeGrepArgs } from './direct-workspace-bridge'

const MAX_GREP_LINE_CHARS = 1_000

const REMOTE_CONTROL_CHAR_RE = /[\0\r\n]/

const REMOTE_UNSET_ENV_VARS =
  'API_KEY ANTHROPIC_API_KEY OPENAI_API_KEY GEMINI_API_KEY GOOGLE_API_KEY DEEPSEEK_API_KEY OPENROUTER_API_KEY ORCA_BOT_TOOLS_TOKEN ORCA_MCP_TOKEN ORCA_MODEL_FABRIC_TOKEN PELAGO_MODEL_FABRIC_TOKEN ORCA_PAIRING_CODE ORCA_REMOTE_PAIRING ORCA_USER_DATA_PATH'
const REMOTE_STRIP_DYNAMIC_ENV =
  'for _k in $(env | awk -F= \'/^(API_KEY|.*_API_KEY|.*_AUTH_TOKEN|.*_SECRET|.*_SECRET_KEY|OPENAI_.*|ANTHROPIC_.*|GEMINI_.*|DEEPSEEK_API_KEY|OPENROUTER_API_KEY|PELAGO_.*|ORCA_.*)=/{print $1}\'); do unset "$_k" 2>/dev/null || true; done'

export function assertNoRemoteControlChars(rawPath: string): void {
  if (REMOTE_CONTROL_CHAR_RE.test(rawPath)) {
    throw new PathSandboxError('Remote file path contains a NUL or line-break control character.')
  }
}

export function extractGrepMatchFilePath(line: string): string {
  const m = /^(.*?):\d+:(?:\d+:)?/.exec(line)
  return m ? m[1]! : line
}

export function buildRemoteListFilesScript(targetPosix: string): string {
  return (
    `cd ${quotePosixShell(targetPosix)} && ` +
    `(command -v rg >/dev/null 2>&1 && rg --no-config --files --hidden --glob '!.git' --color=never --no-follow . || find . -maxdepth 8 -type f -not -path '*/.git/*' -not -name '.git')`
  )
}

export function buildRemoteGrepScript(targetPosix: string, args: DirectBridgeGrepArgs): string {
  // User args.glob MUST precede all mandatory negative exclusions because ripgrep evaluates globs in order (later rules win).
  const rgFlags = [
    '--no-config',
    '--no-follow',
    '--line-number',
    '--column',
    '--no-heading',
    '--color=never',
    ...(args.caseSensitive ? [] : ['--ignore-case']),
    ...(args.regex ? [] : ['--fixed-strings']),
    ...(args.glob ? ['--glob', args.glob] : []),
    '--iglob',
    '!.git/**',
    '--iglob',
    '!**/.git/**',
    '--iglob',
    '!**/.env',
    '--iglob',
    '!**/.env.*',
    '--iglob',
    '!**/*.env',
    '--iglob',
    '!**/*.key',
    '--iglob',
    '!**/*.pem',
    ...PELAGO_DATA_DIR_GLOBS.flatMap((name) => ['--iglob', `!**/${name}/**`]),
    '--iglob',
    '!**/.ssh/**'
  ]
  const grepFlags = ['-rnI', ...(args.caseSensitive ? [] : ['-i']), ...(args.regex ? ['-E'] : ['-F'])]
  return (
    `cd ${quotePosixShell(targetPosix)} && ` +
    `(if command -v rg >/dev/null 2>&1; then rg ${rgFlags.map(quotePosixShell).join(' ')} -- ${quotePosixShell(args.pattern)} .; else grep ${grepFlags.map(quotePosixShell).join(' ')} --exclude-dir=.git ${PELAGO_DATA_DIR_GLOBS.map((name) => `--exclude-dir=${quotePosixShell(name)}`).join(' ')} --exclude-dir=.ssh --exclude='.env' --exclude='.env.*' --exclude='*.env' --exclude='*.key' --exclude='*.pem' -- ${quotePosixShell(args.pattern)} .; fi)`
  )
}

/** Builds the sealed remote command or returns an immediate refusal for unsafe read-only git commands. */
export function prepareRemoteRunCommand(
  targetPosix: string,
  command: string
): { refused: DirectShellResult } | { cmd: string } {
  const trimmedCmd = command.trim()
  const safeGitArgv = buildSafeReadOnlyGitArgv(trimmedCmd, { platform: 'linux' })
  if (
    !safeGitArgv &&
    /^git(?:\.exe)?\s+(?:show|diff|log)\b/i.test(trimmedCmd) &&
    !isStrictReadOnlyShellCommand(trimmedCmd)
  ) {
    const refusal =
      'Refusing read-only Git command targeting sensitive credential paths or unsafe arguments.'
    return {
      refused: {
        exitCode: 1,
        signal: null,
        timedOut: false,
        outputTruncated: false,
        stdout: '',
        stderr: refusal,
        combinedText: `[stderr]\n${refusal}\nexit_code=1`,
        isError: true
      }
    }
  }
  const remoteExecBody = safeGitArgv
    ? `git ${safeGitArgv.map(quotePosixShell).join(' ')}`
    : `/bin/sh -c ${quotePosixShell(command)}`
  return {
    cmd: `cd ${quotePosixShell(targetPosix)} && unset ${REMOTE_UNSET_ENV_VARS} 2>/dev/null || true; ${REMOTE_STRIP_DYNAMIC_ENV}; ${remoteExecBody}`
  }
}

export function formatRemoteListResult(
  out: string,
  displayPath: string,
  limit: number,
  query: string | undefined
): { text: string; isError: boolean } {
  const prefix = displayPath === '.' ? '' : `${displayPath}/`
  const all = out
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^\.\//, ''))
    .filter(Boolean)
    .map((l) => `${prefix}${l}`)
    .filter((l) => !isSensitiveWorkspaceSecretPath(l))
    .filter((l) => !query || l.toLowerCase().includes(query))
    .toSorted()
  const shown = all.slice(0, limit)
  if (shown.length === 0) {
    return { text: `No files found under ${displayPath}.`, isError: false }
  }
  const extra = all.length > limit ? `\n\u2026 (${all.length - limit} more files omitted)` : ''
  return {
    text: `Files under ${displayPath} (${shown.length}/${all.length}):\n${shown.join('\n')}${extra}`,
    isError: false
  }
}

export function formatRemoteGrepResult(
  raw: string,
  displayPath: string,
  pattern: string,
  maxResults: number
): { text: string; isError: boolean } {
  const prefix = displayPath === '.' ? '' : `${displayPath}/`
  const lines = raw
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => `${prefix}${l.replace(/^\.\//, '')}`)
    .filter((l) => !isSensitiveWorkspaceSecretPath(extractGrepMatchFilePath(l)))
    .slice(0, maxResults)
    .map((l) => l.slice(0, MAX_GREP_LINE_CHARS))
  if (lines.length === 0) {
    return { text: `No matches found for "${pattern}".`, isError: false }
  }
  return { text: lines.join('\n'), isError: false }
}

export function formatRemoteShellSuccess(
  stdoutRaw: string,
  stderrRaw: string,
  secrets: readonly string[]
): DirectShellResult {
  const stdout = scrubDirectToolText(stdoutRaw, secrets)
  const stderr = scrubDirectToolText(stderrRaw, secrets)
  const parts = [
    ...(stdout.trim() ? [stdout.trimEnd()] : []),
    ...(stderr.trim() ? [`[stderr]\n${stderr.trimEnd()}`] : []),
    'exit_code=0'
  ]
  return {
    exitCode: 0,
    signal: null,
    timedOut: false,
    outputTruncated: false,
    stdout,
    stderr,
    combinedText: parts.join('\n'),
    isError: false
  }
}

export function formatRemoteShellFailure(
  err: unknown,
  stderrAcc: string,
  timeoutMs: number,
  secrets: readonly string[]
): DirectShellResult {
  const timedOut = isSshExecTimeout(err)
  const exitCode = isSshCommandExitError(err) ? err.exitCode : null
  const stdout = scrubDirectToolText(isSshCommandExitError(err) ? err.stdout : '', secrets)
  const errMsg = scrubDirectToolText(
    stderrAcc || (err instanceof Error ? err.message : String(err)),
    secrets
  )
  const parts = [
    ...(timedOut ? [`[Timed out after ${timeoutMs}ms]`] : []),
    ...(stdout.trim() ? [stdout.trimEnd()] : []),
    ...(errMsg.trim() ? [`[stderr]\n${errMsg.trimEnd()}`] : []),
    `exit_code=${exitCode === null ? 'null' : String(exitCode)}`
  ]
  return {
    exitCode,
    signal: null,
    timedOut,
    outputTruncated: false,
    stdout,
    stderr: errMsg,
    combinedText: parts.join('\n'),
    isError: true
  }
}
