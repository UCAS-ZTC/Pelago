import {
  WINDOWS_CLAUDE_BACKGROUND_JOB_GUARD,
  buildPosixClaudeBackgroundJobGuardLines
} from '../../../agent-hooks/installation/scripts/claude-background-job-guard'
import {
  buildPosixAgentHookPostCommand,
  buildPosixHookMetadataCacheLines
} from '../../../agent-hooks/installation/scripts/hook-post-command'
import { buildHookTmuxPaneCapture } from '../../../agent-hooks/installation/scripts/hook-process-capture'
import {
  WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
  buildPosixHookPayloadCapture,
  buildPosixHookSpoolLines,
  buildWindowsHookEnvironmentGuardLines,
  POSIX_HOOK_STDIN_EXEC
} from '../../../agent-hooks/installation/scripts/hook-stdin-contract'
import { buildWindowsAgentHookCurlPostCommand } from '../../../agent-hooks/installation/commands/windows-agent-hook-post-command'
import {
  buildPosixExternalCliDecisionReplyLines,
  buildPosixExternalCliPreToolUsePreludeLines,
  buildWindowsGateCmdDelegationLines
} from '../../../agent-hooks/gate/windows-pre-tool-use-gate-install'
import {
  buildPosixScrubSafeEnvRestoreLines,
  buildWindowsScrubSafeEnvRestoreLines
} from '../../../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'

export function getManagedScript(target: 'local' | 'posix' = 'local'): string {
  if (target === 'local' && process.platform === 'win32') {
    return [
      '@echo off',
      'setlocal DisableDelayedExpansion',
      ...buildWindowsScrubSafeEnvRestoreLines(),
      ...buildWindowsGateCmdDelegationLines('codex'),
      // Reload the endpoint so surviving PTYs reach the current server after restart.
      WINDOWS_HOOK_ENDPOINT_LOAD_COMMAND,
      ...buildWindowsHookEnvironmentGuardLines(),
      WINDOWS_CLAUDE_BACKGROUND_JOB_GUARD,
      buildWindowsAgentHookCurlPostCommand('codex'),
      'exit /b 0',
      ''
    ].join('\r\n')
  }

  return [
    '#!/bin/sh',
    ...buildPosixScrubSafeEnvRestoreLines(),
    // Same bytes as the default reader; the capture subshell execs cat instead of forking it.
    ...buildPosixHookPayloadCapture('exit', POSIX_HOOK_STDIN_EXEC),
    ...buildPosixExternalCliPreToolUsePreludeLines('codex'),
    ...buildHookTmuxPaneCapture(),
    ...buildPosixHookSpoolLines('codex'),
    ...buildPosixClaudeBackgroundJobGuardLines(),
    ...buildPosixHookMetadataCacheLines(),
    // Reload endpoint state so surviving PTYs keep reporting after restart.
    'load_hook_endpoint() {',
    '  endpoint_path="$1"',
    '  unset ORCA_AGENT_HOOK_TRANSPORT',
    '  case "$endpoint_path" in',
    '    *.cmd)',
    // WSLENV passes endpoint.cmd; parse both `set KEY=VAL` and quoted `set "KEY=VAL"` assignments.
    '      endpoint_cr=$(printf "\\r")',
    '      while IFS= read -r endpoint_line || [ -n "$endpoint_line" ]; do',
    '        endpoint_line=${endpoint_line%"$endpoint_cr"}',
    '        case "$endpoint_line" in',
    '          \'set "\'*\'"\') endpoint_line=${endpoint_line#\'set "\'}; endpoint_line=${endpoint_line%\'"\'} ;;',
    '          \'set \'*) endpoint_line=${endpoint_line#\'set \'} ;;',
    '          *) continue ;;',
    '        esac',
    '        endpoint_key=${endpoint_line%%=*}',
    '        endpoint_val=${endpoint_line#*=}',
    '        case "$endpoint_val" in \'"\'*\'"\') endpoint_val=${endpoint_val#\'"\'}; endpoint_val=${endpoint_val%\'"\'} ;; esac',
    '        case "$endpoint_key" in',
    '          ORCA_AGENT_HOOK_PORT) ORCA_AGENT_HOOK_PORT=$endpoint_val ;;',
    '          ORCA_AGENT_HOOK_TOKEN) ORCA_AGENT_HOOK_TOKEN=$endpoint_val ;;',
    '          ORCA_AGENT_HOOK_ENV) ORCA_AGENT_HOOK_ENV=$endpoint_val ;;',
    '          ORCA_AGENT_HOOK_VERSION) ORCA_AGENT_HOOK_VERSION=$endpoint_val ;;',
    '          ORCA_AGENT_HOOK_TRANSPORT) ORCA_AGENT_HOOK_TRANSPORT=$endpoint_val ;;',
    '        esac',
    '      done < "$endpoint_path"',
    '      ;;',
    '    *)',
    '      . "$endpoint_path" 2>/dev/null || :',
    '      ;;',
    '  esac',
    '}',
    'if [ -n "$ORCA_AGENT_HOOK_ENDPOINT" ] && [ -r "$ORCA_AGENT_HOOK_ENDPOINT" ]; then',
    '  load_hook_endpoint "$ORCA_AGENT_HOOK_ENDPOINT"',
    'fi',
    'if [ -z "$ORCA_AGENT_HOOK_PORT" ] || [ -z "$ORCA_AGENT_HOOK_TOKEN" ] || [ -z "$ORCA_PANE_KEY" ]; then',
    '  if [ -n "$orca_hook_decides" ] && [ "$pelago_fail_policy" = "fail-closed" ]; then pelago_deny_exit "Pelago hook endpoint unavailable (fail-closed)."; fi',
    '  spool_hook_event',
    '  exit 0',
    'fi',
    'post_codex_hook() {',
    '  curl_bin="$1"',
    '  connect_timeout="${2:-0.5}"',
    '  max_time="${3:-${max_time:-1.5}}"',
    // Send JSON through stdin to keep it off argv and avoid path-encoding IDS alerts.
    ...buildPosixAgentHookPostCommand('codex', {
      curlCommand: '"$curl_bin"',
      indent: '    ',
      decisionHeaderVar: 'orca_hook_decides',
      failPolicyHeaderVar: 'pelago_fail_policy',
      cachedMetadata: true,
      windowsCurlFallback: true
    }).map((line) => `  ${line}`),
    '}',
    'is_wsl_runtime() {',
    '  [ -n "$WSL_DISTRO_NAME" ] && return 0',
    '  grep -qiE "microsoft|wsl" /proc/sys/kernel/osrelease /proc/version 2>/dev/null',
    '}',
    'if [ -n "$orca_hook_decides" ]; then',
    '  if orca_hook_reply=$(post_codex_hook curl 0.5 "$max_time" 2>/dev/null); then',
    ...buildPosixExternalCliDecisionReplyLines().map((line) => `    ${line}`),
    '    exit 0',
    '  fi',
    '  if is_wsl_runtime; then',
    '    windows_curl=$(command -v curl.exe 2>/dev/null || true)',
    '    if [ -n "$windows_curl" ] && [ -x "$windows_curl" ]; then',
    '      if orca_hook_reply=$(post_codex_hook "$windows_curl" 3 "$max_time" 2>/dev/null); then',
    ...buildPosixExternalCliDecisionReplyLines().map((line) => `        ${line}`),
    '        exit 0',
    '      fi',
    '    fi',
    '  fi',
    '  if [ "$pelago_fail_policy" = "fail-closed" ]; then pelago_deny_exit "Pelago hook server unreachable (fail-closed)."; fi',
    '  exit 0',
    'fi',
    'if post_codex_hook curl >/dev/null 2>&1; then',
    '  exit 0',
    'fi',
    'if is_wsl_runtime; then',
    '  windows_curl=$(command -v curl.exe 2>/dev/null || true)',
    '  if [ -n "$windows_curl" ] && [ -x "$windows_curl" ]; then',
    '    if post_codex_hook "$windows_curl" 3 5 >/dev/null 2>&1; then',
    '      exit 0',
    '    fi',
    '    # post_codex_hook "$windows_curl" 3 5 >/dev/null 2>&1 || true',
    '  fi',
    'fi',
    'spool_hook_event',
    'exit 0',
    ''
  ].join('\n')
}
