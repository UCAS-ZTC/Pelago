import { CLAUDE_PRE_TOOL_USE_DECISION } from '../../agent-hooks/tool-events/agent-tool-plugin-hooks'
import { CLAUDE_PERMISSION_REQUEST_DECISION } from '../../agent-hooks/server/claude-permission-hook-hold'

/** How long the POSIX script's PreToolUse curl waits for Orca's answer (outlasts 120s human hold). */
export const CLAUDE_PRE_TOOL_USE_ANSWER_WAIT_SECONDS = 126

/**
 * Lets Claude Code's PreToolUse hook print Orca's answer (plugins' `agent.tool.before`), and its
 * PermissionRequest hook print a coordinator's or person's answer, instead of a fixed `{}`. Every
 * other event still prints `{}` before it posts. The answer is printed only when it is a decision
 * for that same event; a timeout, an error or no answer prints `{}`, so Claude asks as usual.
 */
export function buildPosixClaudeDecisionPreludeLines(): string[] {
  return [
    'orca_hook_printed=',
    'orca_hook_answer=',
    'orca_hook_decides=',
    'pelago_fail_policy=fail-open',
    'if [ "${PELAGO_HOOK_FAIL_POLICY:-}" = "fail-closed" ] || [ "${PELAGO_COMPANY_GOVERNED:-}" = "1" ] || [ "${PELAGO_EMPLOYEE_READONLY:-}" = "1" ]; then pelago_fail_policy=fail-closed; fi',
    // An early exit (a skip path) still prints the `{}` Claude Code needs.
    'orca_hook_finish() {',
    '  [ -z "$orca_hook_printed" ] || return 0',
    '  if [ -n "$orca_hook_answer" ]; then printf \'%s\\n\' "$orca_hook_answer"; else printf \'{}\\n\'; fi',
    '}',
    'trap orca_hook_finish EXIT'
  ]
}

/** On macOS also sets `orca_hook_tool_event` for the process capture. Every tool payload, PreToolUse and
 *  PermissionRequest included, has the only `"tool_name":` key, so any other event costs one failed search.
 *  Matches bytes: the patterns are ASCII, and UTF-8 matching decodes the whole payload for every pattern. */
export function buildPosixClaudeDecisionModeLines(): string[] {
  return [
    'orca_hook_tool_event= orca_hook_lc=${LC_ALL+1} orca_hook_lc_all=${LC_ALL-}',
    // Only a key is followed by a colon; a quoted value never is. Elsewhere `*` matches at once, so hosts that
    // never reuse the record run main's searches. dash sets no OSTYPE; /proc, which macOS lacks, tells Linux apart.
    `orca_hook_tool_glob='*"tool_name":*' orca_hook_reuses=1; case "\${OSTYPE-}" in darwin*) ;; '') [ ! -r /proc/self/stat ] || orca_hook_tool_glob='*' orca_hook_reuses= ;; *) orca_hook_tool_glob='*' orca_hook_reuses= ;; esac`,
    'LC_ALL=C',
    'case "$payload" in',
    '  $orca_hook_tool_glob) orca_hook_tool_event=$orca_hook_reuses',
    '    case "$payload" in',
    `      *'"hook_event_name":"PreToolUse"'*|*'"hook_event_name": "PreToolUse"'*) orca_hook_decides=${CLAUDE_PRE_TOOL_USE_DECISION}; max_time=${CLAUDE_PRE_TOOL_USE_ANSWER_WAIT_SECONDS} ;;`,
    // Why 126 s: Orca answers within its 122 s hold; the managed entry's 130 s timeout outlasts both.
    // An async entry's output is ignored, so it answers `{}` first like any other event.
    `      *'"hook_event_name":"PermissionRequest"'*|*'"hook_event_name": "PermissionRequest"'*) if [ -n "\${ORCA_HOOK_ASYNC:-}" ]; then printf '{}\\n'; orca_hook_printed=1; else orca_hook_decides=${CLAUDE_PERMISSION_REQUEST_DECISION}; max_time=126; fi ;;`,
    "      *) printf '{}\\n'; orca_hook_printed=1 ;;",
    '    esac ;;',
    "  *) printf '{}\\n'; orca_hook_printed=1 ;;",
    'esac',
    'if [ -n "$orca_hook_lc" ]; then LC_ALL=$orca_hook_lc_all; else unset LC_ALL; fi'
  ]
}

/** Captures the post's reply; a failed curl's partial body is dropped, spooled and answered `{}`. */
export function wrapPosixClaudeDecisionPost(postLines: readonly string[]): string[] {
  return [
    // An event that asked for no decision discards the reply, so it skips the capture subshell.
    'if [ -z "$orca_hook_decides" ]; then',
    ...postLines.map((line, index) =>
      index === postLines.length - 1 ? `${line} >/dev/null 2>&1 || spool_hook_event` : line
    ),
    '  exit 0',
    'fi',
    ...postLines.map((line, index) =>
      index === 0
        ? `orca_hook_reply=$(${line}`
        : index === postLines.length - 1
          ? `${line} 2>/dev/null) || { orca_hook_reply=; spool_hook_event; }`
          : line
    ),
    // Only an explicit decision for the event that asked is accepted; anything else stays `{}` (or denies under fail-closed).
    'case "$orca_hook_decides:$orca_hook_reply" in',
    `  ${CLAUDE_PRE_TOOL_USE_DECISION}:'{"hookSpecificOutput":{"hookEventName":"PreToolUse"'*'"permissionDecision":"deny"'*'}}')`,
    '    orca_hook_answer=$orca_hook_reply',
    '    printf \'%s\\n\' "$orca_hook_answer"; orca_hook_printed=1',
    '    printf \'%s\\n\' "Tool execution denied by Pelago security gate." >&2',
    '    exit 2 ;;',
    `  ${CLAUDE_PRE_TOOL_USE_DECISION}:'{"hookSpecificOutput":{"hookEventName":"PreToolUse"'*'"permissionDecision":"allow"'*'}}'|${CLAUDE_PRE_TOOL_USE_DECISION}:'{"hookSpecificOutput":{"hookEventName":"PreToolUse"'*'"permissionDecision":"ask"'*'}}')`,
    '    orca_hook_answer=$orca_hook_reply ;;',
    `  ${CLAUDE_PRE_TOOL_USE_DECISION}:'{"hookSpecificOutput":{"hookEventName":"PreToolUse"'*'"updatedInput":'*'}}')`,
    '    if [ "$pelago_fail_policy" = "fail-closed" ]; then',
    '      orca_hook_answer=\'{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Pelago hook gate did not return explicit allow decision (fail-closed)."}}\'',
    '      printf \'%s\\n\' "$orca_hook_answer"; orca_hook_printed=1',
    '      printf \'%s\\n\' "Pelago hook gate did not return explicit allow decision (fail-closed)." >&2',
    '      exit 2',
    '    fi',
    '    orca_hook_answer=$orca_hook_reply ;;',
    `  ${CLAUDE_PERMISSION_REQUEST_DECISION}:'{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"'*'}}}') orca_hook_answer=$orca_hook_reply ;;`,
    '  *)',
    `    if [ "$orca_hook_decides" = "${CLAUDE_PRE_TOOL_USE_DECISION}" ] && [ "$pelago_fail_policy" = "fail-closed" ]; then`,
    '      orca_hook_answer=\'{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Pelago hook server unavailable or did not return explicit allow (fail-closed)."}}\'',
    '      printf \'%s\\n\' "$orca_hook_answer"; orca_hook_printed=1',
    '      printf \'%s\\n\' "Pelago hook server unavailable or did not return explicit allow (fail-closed)." >&2',
    '      exit 2',
    '    fi ;;',
    'esac'
  ]
}
