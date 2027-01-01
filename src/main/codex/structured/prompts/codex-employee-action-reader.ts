// Reads what Codex asks to do. Codex names the item it asks about; the item itself was announced just before.
import { posixShellWords } from '../../../../shared/native-chat/tools/native-chat-tool-preview-prefix'
import type {
  EmployeeAction,
  EmployeeFileChangeEvidence
} from '../../../employee-actions/employee-action'
import { readRecord, readString } from '../../app-server/codex-item-field-readers'
import {
  CODEX_COMMAND_APPROVAL_METHOD,
  CODEX_FILE_CHANGE_APPROVAL_METHOD,
  CODEX_MCP_ELICITATION_METHOD
} from './codex-prompt-registry'
import { isCodexMcpToolApproval } from './codex-mcp-tool-approval'

type Fields = Record<string, unknown>

const POSIX_WRAPPER_RE = /^(?:\/[^\s'"\\]*\/)?(?:ba|z)?sh -l?c (?=['"])/
const POWERSHELL_WRAPPER_RE =
  /^(?:"[^"]*[\\/](?:powershell|pwsh)\.exe"|'[^']*[\\/](?:powershell|pwsh)\.exe'|(?:[a-z]:)?[^\s'"]*?(?:powershell|pwsh)(?:\.exe)?)(?:\s+-(?:NoLogo|NoProfile|NonInteractive))*\s+-(?:Command|c)\s+/i
const CMD_WRAPPER_RE =
  /^(?:"[^"]*[\\/]cmd\.exe"|'[^']*[\\/]cmd\.exe'|(?:[a-z]:)?[^\s'"]*?cmd(?:\.exe)?)(?:\s+\/[dsq])*\s+\/c\s+/i

const BARE_EXPANSION_RE = /(?<!\\)(?:\\\\)*[$\x60]/
// cmd.exe expands `%VAR%`, `!VAR!`, and `^` even inside double quotes; never unwrap when present.
const CMD_UNSAFE_WRAPPER_RE = /[%^!$\x60]/

function unwrapSingleQuotedWord(rest: string, command: string, rejectPattern?: RegExp): string {
  const trimmed = rest.trimEnd()
  if (rejectPattern?.test(trimmed)) {
    return command
  }
  const words = posixShellWords(trimmed)
  return words?.length === 1 ? words[0]! : command
}

/** Whether a POSIX shell would expand something here. One word may change its quotes: `'$p='"'x'; cat "'$p'`, and
 *  a single quote inside double quotes opens nothing. */
function expandsOutsideLiterals(text: string): boolean {
  let quote: '"' | "'" | null = null
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!
    if (quote === "'") {
      quote = char === "'" ? null : quote
    } else if (char === '\\') {
      at += 1
    } else if (char === '$' || char === '\x60') {
      return true
    } else if (char === '"') {
      quote = quote === '"' ? null : '"'
    } else if (char === "'" && quote === null) {
      quote = "'"
    }
  }
  return false
}

// Top-level single-quoted PowerShell here-strings (`@'\n...\n'@`) never expand `$` or backticks inside their body.
const PWSH_LEADING_SINGLE_HERESTRING_RE = /^"@'[ \t]*\r?\n(?:[\s\S]*?\r?\n)?'@/
const PWSH_HERESTRING_START_RE = /^[ \t]*(?:@'|(?:python3?|py)(?:\.exe)?[ \t]+-c[ \t]+@')[ \t]*\r?\n/i
const POSIX_HEREDOC_START_RE = /^[ \t]*(?:cat(?=[ \t<>])[^\r\n]*<<|(?:python3?|py)[ \t]+-[ \t]+<<)/i

/** The command inside the shell Codex starts for it; the text as it is when the wrapping is not certain. */
export function innerCodexCommand(command: string): string {
  const posix = POSIX_WRAPPER_RE.exec(command)
  if (posix) {
    const rest = command.slice(posix[0].length)
    const unwrapped = unwrapSingleQuotedWord(
      rest,
      command,
      rest.startsWith("'") ? undefined : new RegExp(BARE_EXPANSION_RE.source)
    )
    // Never unwrap a PowerShell here-string from a POSIX shell wrapper (single quotes inside break out in Bash).
    return PWSH_HERESTRING_START_RE.test(unwrapped) ? command : unwrapped
  }
  const cmd = CMD_WRAPPER_RE.exec(command)
  if (cmd) {
    const unwrapped = unwrapSingleQuotedWord(command.slice(cmd[0].length), command, CMD_UNSAFE_WRAPPER_RE)
    return PWSH_HERESTRING_START_RE.test(unwrapped) || POSIX_HEREDOC_START_RE.test(unwrapped)
      ? command
      : unwrapped
  }
  const powershell = POWERSHELL_WRAPPER_RE.exec(command)
  if (!powershell) {
    return command
  }
  const rest = command.slice(powershell[0].length)
  // Codex joins the words it started the shell with as a POSIX shell would quote them, whatever the shell. A
  // bare `$` or backtick outside single-quoted literals / leading single-quoted here-strings is not its writing.
  if (expandsOutsideLiterals(rest.replace(PWSH_LEADING_SINGLE_HERESTRING_RE, '"'))) {
    return command
  }
  const unwrapped = unwrapSingleQuotedWord(rest, command)
  return POSIX_HEREDOC_START_RE.test(unwrapped) ? command : unwrapped
}

const unclear = (label: string, detail: unknown): EmployeeAction => ({
  kind: 'unclear',
  label,
  detail: typeof detail === 'string' ? detail : JSON.stringify(detail ?? null, null, 2)
})

function commandAction(source: Fields, label: string): EmployeeAction {
  const { command } = source
  if (typeof command !== 'string' || command.trim() === '') {
    return unclear(label, command ?? source.reason)
  }
  const cwd = readString(source, 'cwd')
  const cleanedCommand = innerCodexCommand(command)
  const rawPurpose =
    readString(source, 'reason') ?? readString(source, 'description') ?? readString(source, 'purpose')
  // Codex's own words for "a rule says to ask" are no purpose.
  const isPurpose =
    rawPurpose && rawPurpose.trim() !== cleanedCommand.trim() && !rawPurpose.trim().endsWith('requires approval by policy')
  const purpose = isPurpose ? rawPurpose.trim() : undefined
  return {
    kind: 'command',
    command: cleanedCommand,
    ...(cwd ? { cwd } : {}),
    ...(purpose ? { purpose } : {})
  }
}

function diffEmptiesExistingFile(diff: unknown): boolean {
  if (typeof diff !== 'string' || diff.trim().length === 0) {
    return false
  }
  let removedNonEmpty = false
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('---') || line.startsWith('+++') || line.startsWith('@@')) {
      continue
    }
    if (line.startsWith('+') && line.slice(1).trim().length > 0) {
      return false
    }
    if (line.startsWith(' ') && line.slice(1).trim().length > 0) {
      return false
    }
    if (line.startsWith('-') && line.slice(1).trim().length > 0) {
      removedNonEmpty = true
    }
  }
  return removedNonEmpty
}

export function codexFileChangeAction(changes: unknown): EmployeeAction {
  if (!Array.isArray(changes) || changes.length === 0) {
    return unclear('Change files', changes)
  }
  const actions = changes.map((value): EmployeeAction | null => {
    const change = readRecord(value)
    const path = readString(change, 'path')
    const kind = readRecord(change.kind)
    const type = readString(kind, 'type')
    const moved = readString(kind, 'move_path') ?? readString(kind, 'movePath')
    if (!path || !type) {
      return null
    }
    if (type === 'delete') {
      return { kind: 'delete', paths: [path] }
    }
    if (type !== 'add' && type !== 'update') {
      return null
    }
    const emptiesFile = type === 'update' && diffEmptiesExistingFile(change.diff)
    return moved
      ? {
          kind: 'several',
          actions: [
            { kind: 'write', paths: [moved], wholeFile: true, ...(emptiesFile ? { emptiesFile: true } : {}) },
            { kind: 'delete', paths: [path] }
          ]
        }
      : { kind: 'write', paths: [path], ...(type === 'add' ? { wholeFile: true } : {}), ...(emptiesFile ? { emptiesFile: true } : {}) }
  })
  return actions.some((action) => action === null)
    ? unclear('Change files', changes)
    : { kind: 'several', actions: actions.flatMap((action) => (action ? [action] : [])) }
}

/** Per-file diffs carried by a Codex `fileChange` item, used to recover pre-mutation content safely. */
export function codexFileChanges(changes: unknown): EmployeeFileChangeEvidence[] {
  if (!Array.isArray(changes)) {
    return []
  }
  const out: EmployeeFileChangeEvidence[] = []
  for (const value of changes) {
    const change = readRecord(value)
    const path = readString(change, 'path')
    const kind = readRecord(change.kind)
    const type = readString(kind, 'type')
    const diff = typeof change.diff === 'string' ? change.diff : ''
    const movePath = readString(kind, 'move_path') ?? readString(kind, 'movePath') ?? null
    if (!path || (type !== 'add' && type !== 'update' && type !== 'delete')) {
      continue
    }
    out.push({
      kind: 'codex_change',
      path,
      changeKind: type,
      diff,
      ...(movePath ? { movePath } : {})
    })
  }
  return out
}

/** What an item that ended has done; null when it changes nothing the record is about. */
export function codexItemAction(item: Fields): EmployeeAction | null {
  switch (item.type) {
    case 'commandExecution':
      return commandAction(item, 'Run a command')
    case 'fileChange':
      return codexFileChangeAction(item.changes)
    case 'mcpToolCall':
      return toolAction(item)
    default:
      return null
  }
}

function toolAction(item: Fields): EmployeeAction | null {
  const [server, tool] = [readString(item, 'server'), readString(item, 'tool')]
  return server && tool ? { kind: 'tool', server, tool, args: readRecord(item.arguments) } : null
}

/** The request as an action; null for a request that is no permission question. `running`: announced items
 *  that have not ended. */
export function readCodexEmployeeAction(
  request: { method: string; params: unknown },
  running: ReadonlyMap<string, Fields>
): { action: EmployeeAction; itemId: string } | null {
  const params = readRecord(request.params)
  const itemId = readString(params, 'itemId') ?? ''
  const item = running.get(itemId)
  switch (request.method) {
    case CODEX_COMMAND_APPROVAL_METHOD: {
      const more = params.networkApprovalContext ?? params.additionalPermissions
      return {
        itemId,
        action:
          more === undefined || more === null
            ? commandAction(typeof params.command === 'string' ? params : { ...item, ...params, command: item?.command }, 'Run a command')
            : unclear('More access for a command', { command: params.command, access: more })
      }
    }
    case CODEX_FILE_CHANGE_APPROVAL_METHOD:
      return {
        itemId,
        action: readString(params, 'grantRoot')
          ? unclear('Write access to a folder', { folder: params.grantRoot, reason: params.reason })
          : codexFileChangeAction(params.changes ?? item?.changes)
      }
    case CODEX_MCP_ELICITATION_METHOD: {
      if (!isCodexMcpToolApproval(params)) {
        return null
      }
      const server = readString(params, 'serverName')
      const calls = [...running].filter(
        ([, entry]) => entry.type === 'mcpToolCall' && readString(entry, 'server') === server
      )
      // One call of this server runs: it is the one asked about. With several, the card says only its words.
      const [only] = calls.length === 1 ? calls : []
      const action = only && toolAction(only[1])
      return {
        itemId: only?.[0] ?? '',
        action:
          action ?? {
            ...unclear(
              readString(params, 'message') ?? 'Use a tool',
              readRecord(params._meta).tool_params ?? params.message
            ),
            ...(server ? { server } : {})
          }
      }
    }
    default:
      return null
  }
}
