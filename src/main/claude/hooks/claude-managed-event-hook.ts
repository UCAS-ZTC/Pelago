import { buildManagedCommandHook } from '../../agent-hooks/installation/configuration/hook-config-schema'
import type { HookCommandConfig } from '../../agent-hooks/installation/configuration/hook-config-schema'
import {
  usesPosixExecHookDrain,
  wrapRuntimeHomeHookCommand
} from '../../agent-hooks/installation/commands/runtime-home-hook-command'
import { dataDirNameOfHookScript } from '../../agent-hooks/installation/scripts/managed-hook-script-path'
import {
  CLAUDE_HOOK_SETTINGS,
  getManagedLifecycleHook,
  getRemoteManagedEventCommand,
  type NativeHookFormOptions
} from './hook-settings'
import { CLAUDE_PRE_TOOL_USE_ANSWER_WAIT_SECONDS } from './claude-hook-decision-script'

// Why 130 s: a worker's request waits up to Orca's 122 s hold, past Claude's own 2:00 auto-block.
const CLAUDE_PERMISSION_HOOK_TIMEOUT_SECONDS = 130
// Why 136 s: outlasts the 126 s PreToolUse curl wait (120 s human hold + margin) plus startup headroom.
const CLAUDE_PRE_TOOL_USE_HOOK_TIMEOUT_SECONDS = Math.max(
  136,
  CLAUDE_PRE_TOOL_USE_ANSWER_WAIT_SECONDS + 10
)

function requiresWindowsBlockingGateScript(
  eventName: string,
  settings: typeof CLAUDE_HOOK_SETTINGS
): boolean {
  return (
    settings.scriptBaseName === 'claude-hook' &&
    (eventName === 'PreToolUse' || eventName === 'PermissionRequest')
  )
}

/** The managed entry for one Claude hook event; blocking events bypass orca-agent-hook.exe on Windows. */
export function getManagedEventHook(
  eventName: string,
  scriptPath: string,
  settings = CLAUDE_HOOK_SETTINGS,
  nativeHookPath: string | null = null,
  options: NativeHookFormOptions = {}
): HookCommandConfig {
  if (process.platform === 'win32') {
    const effectiveNativePath = requiresWindowsBlockingGateScript(eventName, settings)
      ? null
      : nativeHookPath
    const winHook = getManagedLifecycleHook(scriptPath, settings, effectiveNativePath, options)
    if (eventName === 'PermissionRequest') {
      return { ...winHook, timeout: CLAUDE_PERMISSION_HOOK_TIMEOUT_SECONDS }
    }
    if (eventName === 'PreToolUse') {
      return { ...winHook, timeout: CLAUDE_PRE_TOOL_USE_HOOK_TIMEOUT_SECONDS }
    }
    return winHook
  }
  const hook = getPosixManagedEventHook(eventName, scriptPath)
  return eventName === 'PermissionRequest'
    ? { ...hook, timeout: CLAUDE_PERMISSION_HOOK_TIMEOUT_SECONDS }
    : hook
}

const previousPosixCommandByScript = new Map<string, string>()

function getPreviousPosixManagedCommand(scriptBaseName: string, dataDirName: string): string {
  const key = `${dataDirName}/${scriptBaseName}`
  const cached = previousPosixCommandByScript.get(key)
  if (cached !== undefined) {
    return cached
  }
  const command = wrapRuntimeHomeHookCommand(scriptBaseName, {
    dataDirName,
    neutralJsonWhenMissing: true,
    posixExecDrain: false
  })
  previousPosixCommandByScript.set(key, command)
  return command
}

/** Forms an installed entry may take: the .cmd launcher, then the exe forms Orca has written. */
export function getInstalledManagedEventHookForms(
  eventName: string,
  scriptPath: string,
  settings: typeof CLAUDE_HOOK_SETTINGS,
  exePath: string | null
): HookCommandConfig[] {
  const form = (path: string | null, options: NativeHookFormOptions = {}): HookCommandConfig =>
    getManagedEventHook(eventName, scriptPath, settings, path, options)
  if (process.platform !== 'win32' || !settings.usesWindowsCompatLauncher) {
    const current = form(null)
    if (
      !usesPosixExecHookDrain(settings.scriptBaseName) ||
      (process.platform !== 'win32' && eventName === 'PostCompact')
    ) {
      return [current]
    }
    return [
      current,
      {
        ...current,
        command: getPreviousPosixManagedCommand(
          settings.scriptBaseName,
          dataDirNameOfHookScript(scriptPath)
        )
      }
    ]
  }
  // Blocking events MUST use the .cmd -> pelago-gate.ps1 launcher (never pass-through orca-agent-hook.exe).
  if (requiresWindowsBlockingGateScript(eventName, settings)) {
    return [form(null)]
  }
  // An installed exec form proves its CLI accepted it, whatever the probe now reports.
  return exePath
    ? [
        form(null),
        form(exePath, { execForm: true }),
        form(exePath, { execForm: true, unguarded: true }),
        form(exePath)
      ]
    : [form(null)]
}

/** The POSIX managed entry, local or remote; PreToolUse outlasts the script's wait for Orca. */
export function getPosixManagedEventHook(eventName: string, scriptPath: string): HookCommandConfig {
  return buildManagedCommandHook(
    getRemoteManagedEventCommand(eventName, scriptPath),
    eventName === 'PreToolUse' ? CLAUDE_PRE_TOOL_USE_HOOK_TIMEOUT_SECONDS : undefined
  )
}
