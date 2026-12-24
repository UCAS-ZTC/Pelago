// Strict positive allowlist for single read-only shell commands under Pelago Direct governance.
import { tokenizeStrictSingleCommand } from './pelago-direct-command-tokenizer'

const ZERO_ARG_READONLY_CMDS = new Set(['pwd', 'whoami', 'hostname'])
const SAFE_GIT_READONLY_SUBCMDS = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'branch'])
const FORBIDDEN_GIT_FLAGS = new Set([
  '-c',
  '-C',
  '--git-dir',
  '--work-tree',
  '--no-index',
  '--ext-diff',
  '--textconv',
  '--output',
  '-o',
  '-D',
  '-d',
  '-m',
  '-M',
  '-f',
  '--force',
  '--delete',
  '--move',
  '--copy',
  '--set-upstream-to',
  '--unset-upstream'
])

function isUnsafeGitArg(arg: string): boolean {
  if (
    arg === '..' ||
    arg.startsWith('../') ||
    arg.startsWith('..\\') ||
    arg.includes('/..') ||
    arg.includes('\\..') ||
    arg.startsWith('/') ||
    arg.startsWith('\\') ||
    arg.startsWith('~') ||
    /^[a-zA-Z]:/.test(arg) ||
    /[|&;<>`$(){}\r\n]/.test(arg)
  ) {
    return true
  }
  const flagName = arg.includes('=') ? arg.slice(0, arg.indexOf('=')) : arg
  if (FORBIDDEN_GIT_FLAGS.has(flagName)) {
    return true
  }
  const lower = arg.replace(/\\/g, '/').toLowerCase()
  if (
    lower === '.orca' ||
    lower.startsWith('.orca/') ||
    lower.includes('/.orca/') ||
    lower === '.env' ||
    lower.startsWith('.env.') ||
    lower.includes('/.env')
  ) {
    return true
  }
  return false
}

/**
 * Strict positive allowlist for single read-only shell commands (no file-reading binaries like `cat`/`ls`
 * that bypass `resolveSandboxedReadPath`, no chaining, no redirects/subshells, no external API connectors).
 */
export function isStrictReadOnlyShellCommand(command: string): boolean {
  const trimmed = command.trim()
  if (!trimmed) {
    return false
  }
  const tokens = tokenizeStrictSingleCommand(trimmed)
  if (!tokens || tokens.length === 0) {
    return false
  }
  const cmd = tokens[0]?.text.toLowerCase() ?? ''
  if (ZERO_ARG_READONLY_CMDS.has(cmd)) {
    return tokens.length === 1
  }
  if (cmd !== 'git' && cmd !== 'git.exe') {
    return false
  }
  const sub = tokens[1]?.text ?? ''
  if (!SAFE_GIT_READONLY_SUBCMDS.has(sub)) {
    return false
  }
  const rest = tokens.slice(2).map((t) => t.text)
  if (sub === 'branch') {
    // Only allow `git branch`, `git branch --show-current`, or `git branch --list` (never create/delete branches).
    return rest.every(
      (arg) => arg === '--show-current' || arg === '--list' || arg === '-a' || arg === '--all'
    )
  }
  return rest.every((arg) => !isUnsafeGitArg(arg))
}
