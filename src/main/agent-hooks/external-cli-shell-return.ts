// 100% ASCII-safe regexes (\uXXXX escapes) so this module is safe in headless orcad bundles.

// oxlint-disable-next-line eslint/no-control-regex -- intentional ANSI CSI/OSC escape sequence stripping
const ANSI_ESCAPE_RE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])/g
const WIN_SHELL_PROMPT_RE = /^(?:PS\s+[A-Za-z]:\\[^>]*>|PS\s+[^>]*>|[A-Za-z]:\\[^>]*>)$/
const POSIX_SHELL_PROMPT_RE =
  /^(?:[A-Za-z0-9._-]+@[A-Za-z0-9._-]+(?:\s|:)[^\n]*[$#%>]|(?:bash|zsh|fish|sh|dash|ash)-\d+(?:\.\d+)*[$#>]|[~/][^\n]{0,120}\s*[$#%]|[$#%\u276f\u279c\u03bb]\s*)$/
const STRICT_SHELL_END_RE = /[%$#>\u276f\u279c\u03bb\u00bb\u2192]$/
const STRICT_SHELL_HEAD_RE = /^[\u279c\u276f\u03bb]\s/
const AGENT_FOOTER_NOTICE_RE =
  /(?:\?\s*for shortcuts|shift\+tab\s+to\s+cycle|\besc(?:ape)?\s+to\s+cancel\b|\benter\s+to\s+(?:confirm|select|submit)\b|\bpress enter to confirm\b)/i
const AGENT_COMPOSER_RE =
  /(?:^\u203a(?:\s|$)|^(?:claude|codex|pi|omp|gemini)\s*>|\baccept edits\b|\bplan mode\b|\bdo you want to (?:proceed|allow|run)\b|\ballow once\b|\ballow always\b)/i
const CODEX_DISCONNECTED_RE = /disconnected from this task\b[^\n]*/i
const CODEX_RESUME_CMD_RE =
  /\b(?:to reconnect,\s*run:|to continue this session,\s*run:?)\s*(codex(?:\.exe)?\s+resume\s+([A-Za-z0-9._-]+))/i
const CLAUDE_RESUME_CMD_RE =
  /\b(?:resume this session with:?|to continue,\s*run:?)\s*(claude(?:\.exe)?\s+(?:--resume|-r)\s+([A-Za-z0-9._-]+))/i
const PI_RESUME_CMD_RE =
  /\b((?:pi|omp)(?:\.exe)?\s+(?:--session|--resume)\s+([A-Za-z0-9._:/\\-]+))/i
const CRASH_OR_DISCONNECT_HINT_RE =
  /(?:disconnected from this task|connection (?:closed|lost)|session disconnected|exited unexpectedly|to reconnect,\s*run:|segmentation fault|fatal error|killed|oomkilled|sigterm|sigkill|panic:)/i

const BARE_SHELL_NAMES = new Set([
  'bash', 'bash.exe', 'zsh', 'fish', 'sh', 'dash', 'ash', 'ksh',
  'pwsh', 'pwsh.exe', 'powershell', 'powershell.exe', 'cmd', 'cmd.exe',
  'nu', 'nu.exe', 'nushell'
])

export type ExternalCliStatus = 'idle' | 'working' | 'blocked' | 'done' | 'error' | 'exited'

export type DisconnectedAgentBanner = {
  agent: string
  sessionId?: string
  resumeCommand?: string
  reason: string
}

export type ShellReturnProbeInput = {
  currentState: ExternalCliStatus
  agentType?: string | null
  foregroundProcess?: string | null
  screen?: string | null
  exitCode?: number | null
  goneForMs?: number
  exitGraceMs?: number
}

export type ShellReturnReconciliation = {
  returnedToShell: boolean
  reconciledState: ExternalCliStatus
  crashed: boolean
  reason:
    | 'disconnected_banner'
    | 'non_zero_exit'
    | 'clean_exit'
    | 'bare_shell_process'
    | 'bare_shell_screen'
    | 'within_exit_grace'
    | 'agent_still_active'
  shellName?: string
  resumeCommand?: string
  sessionId?: string
  detail?: string
}

export function stripAnsiSequences(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, '')
}

export function normalizeShellProcessName(processName: string | null | undefined): string | null {
  if (!processName) {
    return null
  }
  const trimmed = processName.trim()
  if (!trimmed) {
    return null
  }
  const base = trimmed.split(/[\\/]/).pop() ?? trimmed
  const withoutLoginDash = base.startsWith('-') ? base.slice(1) : base
  const normalized = withoutLoginDash.toLowerCase()
  return BARE_SHELL_NAMES.has(normalized) ? normalized : null
}

export function isBareShellProcessName(processName: string | null | undefined): boolean {
  return normalizeShellProcessName(processName) !== null
}

export function detectShellNameFromPromptLine(line: string): string | undefined {
  const trimmed = line.trim()
  if (/^PS\s+/i.test(trimmed)) {
    return 'pwsh'
  }
  if (/^[A-Za-z]:\\[^>]*>$/.test(trimmed)) {
    return 'cmd.exe'
  }
  if (/^bash-\d/i.test(trimmed)) {
    return 'bash'
  }
  if (/^zsh/i.test(trimmed) || trimmed.endsWith('%')) {
    return 'zsh'
  }
  if (trimmed.endsWith('$') || trimmed.endsWith('#')) {
    return 'sh'
  }
  return undefined
}

/**
 * Returns true when `screen` ends at a bare interactive shell prompt (`bash`, `zsh`, `pwsh`,
 * `cmd.exe`, etc.) with no active agent composer, footer, or interactive permission prompt.
 */
export function isBareInteractiveShellScreen(screen: string | null | undefined): boolean {
  if (!screen) {
    return false
  }
  const clean = stripAnsiSequences(screen)
  const lines = clean.split(/\r?\n/)
  let lastLine = ''
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim()
    if (trimmed) {
      lastLine = trimmed
      break
    }
  }
  if (!lastLine) {
    return false
  }
  const matchesWindows = WIN_SHELL_PROMPT_RE.test(lastLine)
  const matchesPosix = POSIX_SHELL_PROMPT_RE.test(lastLine)
  if (!matchesWindows && !matchesPosix) {
    if (!STRICT_SHELL_END_RE.test(lastLine) && !STRICT_SHELL_HEAD_RE.test(lastLine)) {
      return false
    }
    // Reject XML/HTML closing tags like "</tag>" ending in ">".
    if (lastLine.endsWith('>') && lastLine.includes('<')) {
      return false
    }
  }
  for (let i = lines.length - 1, seen = 0; i >= 0 && seen < 8; i--) {
    const trimmed = lines[i].trim()
    if (!trimmed) {
      continue
    }
    seen += 1
    if (AGENT_FOOTER_NOTICE_RE.test(trimmed)) {
      return false
    }
    if (seen <= 4 && AGENT_COMPOSER_RE.test(trimmed)) {
      return false
    }
  }
  return true
}

export function detectDisconnectedAgentBanner(
  screen: string | null | undefined
): DisconnectedAgentBanner | null {
  if (!screen) {
    return null
  }
  const clean = stripAnsiSequences(screen)
  if (!isBareInteractiveShellScreen(clean)) {
    return null
  }
  const rawLines = clean.split(/\r?\n/)
  const tail: string[] = []
  let skippedPrompt = false
  for (let i = rawLines.length - 1; i >= 0 && tail.length < 16; i--) {
    const trimmed = rawLines[i].trim()
    if (!trimmed) {
      continue
    }
    if (!skippedPrompt) {
      skippedPrompt = true
      continue
    }
    tail.push(trimmed)
  }
  if (tail.length === 0) {
    return null
  }
  tail.reverse()
  const block = tail.join('\n')

  const codexMatch = CODEX_RESUME_CMD_RE.exec(block)
  if (codexMatch) {
    return {
      agent: 'codex',
      sessionId: codexMatch[2],
      resumeCommand: codexMatch[1].trim(),
      reason: CODEX_DISCONNECTED_RE.exec(block)?.[0].trim() ?? 'Disconnected from task'
    }
  }
  const claudeMatch = CLAUDE_RESUME_CMD_RE.exec(block)
  if (claudeMatch) {
    return {
      agent: 'claude',
      sessionId: claudeMatch[2],
      resumeCommand: claudeMatch[1].trim(),
      reason: CRASH_OR_DISCONNECT_HINT_RE.exec(block)?.[0].trim() ?? 'Session exited'
    }
  }
  const hintMatch = CRASH_OR_DISCONNECT_HINT_RE.exec(block)
  if (hintMatch) {
    const piMatch = PI_RESUME_CMD_RE.exec(block)
    if (piMatch) {
      const cmd = piMatch[1].trim()
      return {
        agent: cmd.toLowerCase().startsWith('omp') ? 'omp' : 'pi',
        sessionId: piMatch[2],
        resumeCommand: cmd,
        reason: hintMatch[0].trim()
      }
    }
    return {
      agent: 'external-cli',
      reason: hintMatch[0].trim()
    }
  }
  return null
}

/**
 * Reconciles an external CLI's reported status when the process exits cleanly or crashes back to a
 * bare interactive shell, preventing panes from remaining stuck in `working` or `blocked`.
 */
export function reconcileExternalCliShellReturn(
  input: ShellReturnProbeInput
): ShellReturnReconciliation {
  const processShell = normalizeShellProcessName(input.foregroundProcess)
  const cleanScreen = input.screen ? stripAnsiSequences(input.screen) : ''
  const bareScreen = cleanScreen ? isBareInteractiveShellScreen(cleanScreen) : false
  const lastLine = lastNonEmptyLine(cleanScreen)
  const detectedShell = processShell ?? (bareScreen ? detectShellNameFromPromptLine(lastLine) : undefined)
  const banner = bareScreen ? detectDisconnectedAgentBanner(cleanScreen) : null

  if (banner) {
    return {
      returnedToShell: true,
      reconciledState: 'error',
      crashed: true,
      reason: 'disconnected_banner',
      shellName: detectedShell,
      resumeCommand: banner.resumeCommand,
      sessionId: banner.sessionId,
      detail: banner.reason
    }
  }

  if (typeof input.exitCode === 'number' && Number.isFinite(input.exitCode)) {
    if (input.exitCode !== 0) {
      return {
        returnedToShell: true,
        reconciledState: 'error',
        crashed: true,
        reason: 'non_zero_exit',
        shellName: detectedShell,
        detail: `External CLI exited with code ${input.exitCode}`
      }
    }
    return {
      returnedToShell: true,
      reconciledState: 'exited',
      crashed: false,
      reason: 'clean_exit',
      shellName: detectedShell
    }
  }

  if (!processShell && !bareScreen) {
    return {
      returnedToShell: false,
      reconciledState: input.currentState,
      crashed: false,
      reason: 'agent_still_active'
    }
  }

  const graceMs = Math.max(0, input.exitGraceMs ?? 0)
  const goneForMs = Math.max(0, input.goneForMs ?? graceMs)
  if (goneForMs < graceMs) {
    return {
      returnedToShell: false,
      reconciledState: input.currentState,
      crashed: false,
      reason: 'within_exit_grace',
      shellName: detectedShell
    }
  }

  return {
    returnedToShell: true,
    reconciledState: 'exited',
    crashed: false,
    reason: processShell ? 'bare_shell_process' : 'bare_shell_screen',
    shellName: detectedShell
  }
}

function lastNonEmptyLine(text: string): string {
  const lines = text.split(/\r?\n/)
  for (let i = lines.length - 1; i >= 0; i--) {
    const trimmed = lines[i].trim()
    if (trimmed) {
      return trimmed
    }
  }
  return ''
}
