import { statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ExternalCliGateAgent } from '../../../shared/approvals/unified-approval-ask'
import { hardenWindowsCredentialPath } from '../../../shared/secure-storage/windows-credential-file-io'
import {
  refreshManagedScriptIfPresent,
  restoreManagedScript
} from '../installation/scripts/managed-hook-script-refresh'
import { writeManagedScript } from '../installation/scripts/managed-hook-script-write'
import {
  buildWindowsPreToolUseGateScript,
  PELAGO_WINDOWS_GATE_SCRIPT_NAME,
  PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT
} from './windows-pre-tool-use-gate-script'

export type WindowsPowerShellRunner = {
  exe: string
  kind: 'powershell' | 'pwsh'
  bare: boolean
}

export type WindowsGateEnv = {
  env?: Readonly<Record<string, string | undefined>>
  exists?: (filePath: string) => boolean
}

const EXE_NEEDS_QUOTE_RE = /[\s$&();'"]/

function isFileSync(filePath: string): boolean {
  try {
    return !statSync(filePath).isDirectory()
  } catch {
    return false
  }
}

function readEnvCaseInsensitive(
  env: Readonly<Record<string, string | undefined>>,
  name: string
): string {
  const direct = env[name]
  if (direct !== undefined) {
    return direct
  }
  const lower = name.toLowerCase()
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === lower && value !== undefined) {
      return value
    }
  }
  return ''
}

function joinWinPath(base: string, ...parts: string[]): string {
  const sep = base.includes('\\') ? '\\' : '/'
  let out = base
  for (const part of parts) {
    if (!part) {
      continue
    }
    out = out.endsWith('\\') || out.endsWith('/') ? `${out}${part}` : `${out}${sep}${part}`
  }
  return out
}

/** Resolves Windows PowerShell 5.1 (`powershell.exe`) or PowerShell 7 (`pwsh.exe`). */
export function resolveWindowsPowerShellRunner(
  options?: WindowsGateEnv
): WindowsPowerShellRunner | null {
  const env = options?.env ?? process.env
  const exists = options?.exists ?? isFileSync
  const sysRoot = readEnvCaseInsensitive(env, 'SystemRoot').trim() || 'C:\\Windows'
  const systemPs51 = joinWinPath(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  if (exists(systemPs51)) {
    return { exe: systemPs51, kind: 'powershell', bare: false }
  }
  const dirs = readEnvCaseInsensitive(env, 'PATH')
    .split(';')
    .map((raw) => raw.trim().replace(/^"+|"+$/g, '').trim())
    .filter(Boolean)
  for (const dir of dirs) {
    if (exists(joinWinPath(dir, 'powershell.exe'))) {
      return { exe: 'powershell.exe', kind: 'powershell', bare: true }
    }
  }
  for (const dir of dirs) {
    if (exists(joinWinPath(dir, 'pwsh.exe'))) {
      return { exe: 'pwsh.exe', kind: 'pwsh', bare: true }
    }
  }
  return null
}

function psSingleQuote(value: string): string {
  return `'${value.replaceAll("'", "''")}'`
}

/** Builds a safe command line invoking `pelago-gate.ps1` (double-quoted for cmd.exe/CreateProcess; optional PowerShell quoting). */
export function buildWindowsPreToolUseGateCommand(
  scriptPath: string,
  agent: ExternalCliGateAgent,
  runner: WindowsPowerShellRunner,
  options?: { shell?: 'cmd' | 'powershell' }
): string {
  const slashScript = scriptPath.replaceAll('\\', '/')
  const scriptArg =
    options?.shell === 'powershell' && /[$`"]/.test(slashScript)
      ? psSingleQuote(slashScript)
      : `"${slashScript.replaceAll('"', '')}"`
  const slashExe = runner.exe.replaceAll('\\', '/')
  const exePart = runner.bare
    ? runner.exe
    : EXE_NEEDS_QUOTE_RE.test(slashExe)
      ? `"${slashExe}"`
      : slashExe
  return `${exePart} -NoProfile -ExecutionPolicy Bypass -File ${scriptArg} -Agent ${agent}`
}

export function getWindowsPreToolUseGateScriptPath(siblingScriptPath: string): string {
  return join(dirname(siblingScriptPath), PELAGO_WINDOWS_GATE_SCRIPT_NAME)
}

export function installWindowsPreToolUseGateScript(siblingScriptPath: string): string {
  const gatePath = getWindowsPreToolUseGateScriptPath(siblingScriptPath)
  writeManagedScript(gatePath, buildWindowsPreToolUseGateScript())
  if (process.platform === 'win32') {
    void hardenWindowsCredentialPath(gatePath, false).catch(() => undefined)
  }
  return gatePath
}

export async function refreshWindowsPreToolUseGateScript(
  siblingScriptPath: string,
  createIfSiblingPresent = false
): Promise<void> {
  const gatePath = getWindowsPreToolUseGateScriptPath(siblingScriptPath)
  const content = buildWindowsPreToolUseGateScript()
  await (createIfSiblingPresent
    ? restoreManagedScript(gatePath, content)
    : refreshManagedScriptIfPresent(gatePath, content))
  if (process.platform === 'win32') {
    await hardenWindowsCredentialPath(gatePath, false).catch(() => undefined)
  }
}

/**
 * Generates `.cmd` shim delegation lines that forward execution to a sibling `pelago-gate.ps1`
 * whenever present, propagating exit codes outside any `(...)` block (avoiding DisableDelayedExpansion
 * parse-time `%ERRORLEVEL%` expansion), and failing closed for governed/read-only sessions if absent.
 */
export function buildWindowsGateCmdDelegationLines(agent: ExternalCliGateAgent): string[] {
  const denyJson =
    agent === 'claude'
      ? '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Pelago blocking gate script missing (fail-closed)."}}'
      : '{"decision":"block","reason":"Pelago blocking gate script missing (fail-closed)."}'
  return [
    `set "PELAGO_GATE_PS1=%~dp0${PELAGO_WINDOWS_GATE_SCRIPT_NAME}"`,
    'if not exist "%PELAGO_GATE_PS1%" goto :pelago_gate_absent',
    'set "PELAGO_PS_EXE=%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe"',
    'if exist "%PELAGO_PS_EXE%" goto :pelago_gate_run_ps',
    'where pwsh.exe >nul 2>nul',
    'if not errorlevel 1 goto :pelago_gate_run_pwsh',
    'goto :pelago_gate_absent',
    ':pelago_gate_run_ps',
    `"%PELAGO_PS_EXE%" -NoProfile -ExecutionPolicy Bypass -File "%PELAGO_GATE_PS1%" -Agent ${agent}`,
    'exit /b %ERRORLEVEL%',
    ':pelago_gate_run_pwsh',
    `pwsh.exe -NoProfile -ExecutionPolicy Bypass -File "%PELAGO_GATE_PS1%" -Agent ${agent}`,
    'exit /b %ERRORLEVEL%',
    ':pelago_gate_absent',
    'set "PELAGO_GATE_CLOSED="',
    'if /i "%PELAGO_HOOK_FAIL_POLICY%"=="fail-closed" set "PELAGO_GATE_CLOSED=1"',
    'if "%PELAGO_COMPANY_GOVERNED%"=="1" set "PELAGO_GATE_CLOSED=1"',
    'if "%PELAGO_EMPLOYEE_READONLY%"=="1" set "PELAGO_GATE_CLOSED=1"',
    'if defined PELAGO_GATE_CLOSED (',
    `  echo ${denyJson}`,
    '  >&2 echo Pelago blocking gate script missing ^(fail-closed^).',
    '  exit /b 2',
    ')'
  ]
}

/**
 * Emits POSIX shell lines that detect PreToolUse for Codex/Grok and honor fail-open/fail-closed policy
 * without putting any session token on curl argv (tokens are passed via curl -K fd).
 */
export function buildPosixExternalCliPreToolUsePreludeLines(
  agent: 'codex' | 'grok'
): string[] {
  const protocol = PRE_TOOL_USE_DECISION_PROTOCOL_BY_AGENT[agent]
  return [
    'pelago_fail_policy=fail-open',
    'if [ "${PELAGO_HOOK_FAIL_POLICY:-}" = "fail-closed" ] || [ "${PELAGO_COMPANY_GOVERNED:-}" = "1" ] || [ "${PELAGO_EMPLOYEE_READONLY:-}" = "1" ]; then pelago_fail_policy=fail-closed; fi',
    'orca_hook_decides=',
    'case "$payload" in',
    `  *'"hook_event_name":"PreToolUse"'*|*'"hook_event_name": "PreToolUse"'*|*'"hookEventName":"PreToolUse"'*|*'"hookEventName": "PreToolUse"'*) orca_hook_decides=${protocol}; max_time=126 ;;`,
    'esac',
    'pelago_deny_exit() {',
    '  printf \'{"decision":"block","reason":"%s"}\\n\' "$1"',
    '  printf \'%s\\n\' "$1" >&2',
    '  exit 2',
    '}'
  ]
}

export function buildPosixExternalCliDecisionReplyLines(): string[] {
  return [
    'case "$orca_hook_reply" in',
    '  *\'"permissionDecision":"deny"\'*|*\'"decision":"block"\'*|*\'"decision":"deny"\'*)',
    '    printf \'%s\\n\' "$orca_hook_reply"',
    '    printf \'%s\\n\' "Tool execution denied by Pelago security gate." >&2',
    '    exit 2',
    '    ;;',
    '  *\'"permissionDecision":"allow"\'*|*\'"decision":"allow"\'*|*\'"updatedInput"\'*)',
    '    printf \'%s\\n\' "$orca_hook_reply"',
    '    exit 0',
    '    ;;',
    'esac',
    'if [ "$pelago_fail_policy" = "fail-closed" ]; then',
    '  pelago_deny_exit "Pelago hook gate did not return an explicit allow decision (fail-closed)."',
    'fi'
  ]
}
