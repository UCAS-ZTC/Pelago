// Privacy-first lightweight foreground window title & app name helper for Quick Chat.
// Only invoked when the user explicitly opts in (`quickChatForegroundContextEnabled === true`).
// Never performs screen recording, screenshot capture, or keylogging.
import { runProcess } from '@orca/process-host'
import type { ForegroundWindowContext } from '../../../shared/window-surfaces/quick-chat-types'

const CAPTURE_TIMEOUT_MS = 1200
const MAX_APP_NAME_CHARS = 80
const MAX_TITLE_CHARS = 160
const SELF_APP_RE = /^(?:pelago|orca|electron)$/i

export type ForegroundProcessRunner = typeof runProcess

export type CaptureForegroundContextOptions = {
  enabled: boolean
  platform?: NodeJS.Platform
  runner?: ForegroundProcessRunner
  now?: () => number
}

function sanitizeLine(raw: string, maxChars: number): string {
  let out = ''
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i)
    out += code <= 0x1f || code === 0x7f ? ' ' : raw[i]
  }
  const cleaned = out.replace(/\s+/g, ' ').trim()
  if (cleaned.length <= maxChars) {
    return cleaned
  }
  return `${cleaned.slice(0, maxChars - 1)}...`
}

function isSelfWindow(appName: string, windowTitle: string): boolean {
  if (SELF_APP_RE.test(appName.trim())) {
    return true
  }
  return /^pelago\b/i.test(windowTitle.trim())
}

const WIN32_FOREGROUND_PS_SCRIPT = [
  'Add-Type -TypeDefinition @"',
  'using System;',
  'using System.Runtime.InteropServices;',
  'using System.Text;',
  'public static class PelagoFg {',
  '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
  '  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder b, int max);',
  '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);',
  '}',
  '"@',
  '$h = [PelagoFg]::GetForegroundWindow()',
  'if ($h -eq [IntPtr]::Zero) { exit 0 }',
  '$sb = New-Object System.Text.StringBuilder 256',
  '[void][PelagoFg]::GetWindowText($h, $sb, $sb.Capacity)',
  '$pidOut = 0',
  '[void][PelagoFg]::GetWindowThreadProcessId($h, [ref]$pidOut)',
  '$p = Get-Process -Id $pidOut -ErrorAction SilentlyContinue',
  '$app = if ($p) { $p.ProcessName } else { "" }',
  'Write-Output ($app + "`t" + $sb.ToString())'
].join('\n')

const MACOS_FOREGROUND_APPLESCRIPT = [
  'tell application "System Events"',
  '  set frontApp to first application process whose frontmost is true',
  '  set appName to name of frontApp',
  '  set winTitle to ""',
  '  try',
  '    set winTitle to name of front window of frontApp',
  '  end try',
  '  return appName & tab & winTitle',
  'end tell'
].join('\n')

export function parseForegroundTabOutput(
  stdout: string,
  capturedAt: number
): ForegroundWindowContext | null {
  const firstLine = stdout.split(/\r?\n/).find((line) => line.trim().length > 0)
  if (!firstLine) {
    return null
  }
  const tabIndex = firstLine.indexOf('\t')
  const rawApp = tabIndex !== -1 ? firstLine.slice(0, tabIndex) : firstLine
  const rawTitle = tabIndex !== -1 ? firstLine.slice(tabIndex + 1) : ''
  const appName = sanitizeLine(rawApp, MAX_APP_NAME_CHARS)
  const windowTitle = sanitizeLine(rawTitle, MAX_TITLE_CHARS)
  if (!appName && !windowTitle) {
    return null
  }
  if (isSelfWindow(appName, windowTitle)) {
    return null
  }
  return {
    appName: appName || windowTitle,
    windowTitle: windowTitle || appName,
    capturedAt
  }
}

/**
 * Captures ONLY the active foreground window's app name & title when explicitly opted in.
 * Returns `null` immediately without spawning anything when `enabled` is false.
 */
export async function captureForegroundWindowContext(
  options: CaptureForegroundContextOptions
): Promise<ForegroundWindowContext | null> {
  if (options.enabled !== true) {
    return null
  }
  const platform = options.platform ?? process.platform
  const runner = options.runner ?? runProcess
  const now = options.now ?? Date.now

  try {
    if (platform === 'win32') {
      const result = await runner({
        program: 'powershell.exe',
        args: [
          '-NoProfile',
          '-NonInteractive',
          '-WindowStyle',
          'Hidden',
          '-Command',
          WIN32_FOREGROUND_PS_SCRIPT
        ],
        timeoutMs: CAPTURE_TIMEOUT_MS,
        maxOutputBytes: 8 * 1024,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      if (result.timedOut || result.code !== 0) {
        return null
      }
      return parseForegroundTabOutput(result.stdout, now())
    }

    if (platform === 'darwin') {
      const result = await runner({
        program: 'osascript',
        args: ['-e', MACOS_FOREGROUND_APPLESCRIPT],
        timeoutMs: CAPTURE_TIMEOUT_MS,
        maxOutputBytes: 8 * 1024,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      if (result.timedOut || result.code !== 0) {
        return null
      }
      return parseForegroundTabOutput(result.stdout, now())
    }

    if (platform === 'linux') {
      const result = await runner({
        program: 'xdotool',
        args: ['getactivewindow', 'getwindowname'],
        timeoutMs: CAPTURE_TIMEOUT_MS,
        maxOutputBytes: 8 * 1024,
        stdio: ['ignore', 'pipe', 'pipe']
      })
      if (result.timedOut || result.code !== 0) {
        return null
      }
      return parseForegroundTabOutput(result.stdout, now())
    }

    return null
  } catch {
    return null
  }
}
