import { buildPosixFormHookPostCommand } from '../agent-hooks/installation/scripts/hook-post-command'
import { getSharedManagedScriptPath } from '../agent-hooks/installation/scripts/managed-hook-script-path'
import { wrapPosixHookCommand } from '../agent-hooks/installation/commands/posix-hook-command'
import { wrapWindowsBatchHookCommand } from '../agent-hooks/installation/commands/windows-direct-cmd-hook-command'
import {
  buildPosixHookPayloadCapture,
  buildPosixHookSpoolLines,
  POSIX_HOOK_JSON_STDIN
} from '../agent-hooks/installation/scripts/hook-stdin-contract'
import {
  buildWindowsGrokHookScript,
  GROK_HOME_ENVELOPE_MAX_LENGTH
} from './windows-grok-hook-script'
import {
  buildPosixExternalCliDecisionReplyLines,
  buildPosixExternalCliPreToolUsePreludeLines
} from '../agent-hooks/gate/windows-pre-tool-use-gate-install'
import { buildPosixScrubSafeEnvRestoreLines } from '../../shared/agent-hook-listener/transport/agent-hook-scrub-safe-env'

export function getGrokManagedScriptFileName(): string {
  return process.platform === 'win32' ? 'grok-hook.cmd' : 'grok-hook.sh'
}

export function getGrokManagedScriptPath(): string {
  return getSharedManagedScriptPath(getGrokManagedScriptFileName())
}

export function getGrokManagedCommand(scriptPath: string): string {
  return process.platform === 'win32'
    ? wrapWindowsBatchHookCommand(scriptPath)
    : wrapPosixHookCommand(scriptPath)
}

export function getGrokManagedScript(target: 'local' | 'posix' = 'local'): string {
  if (target === 'local' && process.platform === 'win32') {
    return buildWindowsGrokHookScript()
  }

  return [
    '#!/bin/sh',
    ...buildPosixScrubSafeEnvRestoreLines(),
    ...buildPosixHookPayloadCapture('exit', POSIX_HOOK_JSON_STDIN),
    ...buildPosixExternalCliPreToolUsePreludeLines('grok'),
    ...buildPosixHookSpoolLines('grok'),
    'if [ -n "$ORCA_AGENT_HOOK_ENDPOINT" ] && [ -r "$ORCA_AGENT_HOOK_ENDPOINT" ]; then',
    '  . "$ORCA_AGENT_HOOK_ENDPOINT" 2>/dev/null || :',
    'fi',
    'if [ -z "$ORCA_AGENT_HOOK_PORT" ] || [ -z "$ORCA_AGENT_HOOK_TOKEN" ] || [ -z "$ORCA_PANE_KEY" ]; then',
    '  if [ -n "$orca_hook_decides" ] && [ "$pelago_fail_policy" = "fail-closed" ]; then pelago_deny_exit "Pelago hook endpoint unavailable (fail-closed)."; fi',
    '  spool_hook_event',
    '  exit 0',
    'fi',
    'grok_home=',
    `if [ -n "\${GROK_HOME:-}" ] && [ "\${#GROK_HOME}" -le ${GROK_HOME_ENVELOPE_MAX_LENGTH} ]; then`,
    '  grok_home=$GROK_HOME',
    'fi',
    'if [ -n "$orca_hook_decides" ]; then',
    `  if orca_hook_reply=$(${buildPosixFormHookPostCommand({
      pathname: '/hook/grok',
      includeLaunchToken: true,
      decisionHeaderVar: 'orca_hook_decides',
      failPolicyHeaderVar: 'pelago_fail_policy',
      maxTimeVar: 'max_time',
      dataUrlencodeFields: [
        'paneKey=${ORCA_PANE_KEY}',
        'tabId=${ORCA_TAB_ID}',
        'worktreeId=${ORCA_WORKTREE_ID}',
        'env=${ORCA_AGENT_HOOK_ENV}',
        'version=${ORCA_AGENT_HOOK_VERSION}',
        'grokHome=${grok_home}'
      ],
      suffix: ' 2>/dev/null'
    }).join('\n')}); then`,
    ...buildPosixExternalCliDecisionReplyLines().map((line) => `    ${line}`),
    '    exit 0',
    '  fi',
    '  if [ "$pelago_fail_policy" = "fail-closed" ]; then pelago_deny_exit "Pelago hook server unreachable (fail-closed)."; fi',
    '  exit 0',
    'fi',
    ...buildPosixFormHookPostCommand({
      pathname: '/hook/grok',
      includeLaunchToken: true,
      dataUrlencodeFields: [
        'paneKey=${ORCA_PANE_KEY}',
        'tabId=${ORCA_TAB_ID}',
        'worktreeId=${ORCA_WORKTREE_ID}',
        'env=${ORCA_AGENT_HOOK_ENV}',
        'version=${ORCA_AGENT_HOOK_VERSION}',
        'grokHome=${grok_home}'
      ],
      suffix: ' >/dev/null 2>&1 || spool_hook_event'
    }),
    'exit 0',
    ''
  ].join('\n')
}
