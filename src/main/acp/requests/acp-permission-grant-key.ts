// Strictly scoped permission grant-key derivation for external ACP requests (W0-05).
import type { RequestPermissionRequest } from '../generated/acp-protocol.generated'

const SHELL_TOOL_NAME_RE =
  /(?:^|[_.:/-])(?:shell|bash|zsh|fish|cmd|powershell|pwsh|terminal|exec|execute|run_shell|run_command|execute_command|run_terminal_command)(?:$|[_.:/-])/i
const DELETE_TOOL_NAME_RE =
  /(?:^|[_.:/-])(?:delete|remove|unlink|rmdir|erase|destroy|drop|purge|wipe)(?:$|[_.:/-])/i
const WRITE_TOOL_NAME_RE =
  /(?:^|[_.:/-])(?:write|edit|patch|create|replace|rename|move|append|modify|update|apply_patch|multi_edit|notebook_edit)(?:$|[_.:/-])/i

// Shell control operators, chaining, redirection, subshells, expansion, and control bytes.
const COMPLEX_SHELL_OPERATOR_RE = /[\r\n\0;|&<>`()]|\$\(|\$\{/
const ENV_ASSIGNMENT_PREFIX_RE = /^[A-Za-z_][A-Za-z0-9_]*=/
const DESTRUCTIVE_OR_WRAPPER_SHELL_COMMANDS = new Set<string>([
  'rm', 'rmdir', 'del', 'erase', 'rd', 'shred', 'unlink', 'mkfs', 'dd', 'format', 'diskpart',
  'fdisk', 'remove-item', 'ri', 'clear-content', 'sudo', 'su', 'doas', 'chmod', 'chown', 'icacls',
  // ast-grep-ignore: no-bare-taskkill -- a name to recognise in a command, never started here
  'taskkill',
  'takeown', 'kill', 'pkill', 'killall', 'shutdown', 'reboot', 'halt', 'poweroff',
  'eval', 'exec', 'xargs', 'env', 'sh', 'bash', 'zsh', 'dash', 'fish', 'ksh', 'cmd', 'cmd.exe',
  'powershell', 'powershell.exe', 'pwsh', 'pwsh.exe', 'curl', 'wget', 'nc', 'ncat', 'netcat',
  'ssh', 'scp', 'sftp', 'rsync', 'invoke-webrequest', 'iwr', 'irm', 'invoke-restmethod'
])

const COMMAND_KEYS = ['command', 'cmd', 'script', 'commandLine', 'command_line'] as const
const CWD_KEYS = ['cwd', 'workdir', 'workingDirectory', 'working_directory', 'directory', 'dir'] as const
const PATH_KEYS = [
  'path', 'file_path', 'filePath', 'target_path', 'targetPath', 'file', 'filename', 'uri',
  'source', 'src', 'from', 'destination', 'dest', 'to', 'old_path', 'oldPath', 'new_path', 'newPath',
  'directory', 'dir', 'cwd'
] as const
const SEARCH_KEYS = ['path', 'cwd', 'directory', 'dir', 'glob', 'pattern', 'query', 'search', 'regex'] as const
const FETCH_KEYS = ['url', 'uri', 'href', 'endpoint', 'host', 'domain'] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readNestedString(obj: unknown, ...keys: string[]): string | null {
  let cursor: unknown = obj
  for (const key of keys) {
    if (!isRecord(cursor) || !(key in cursor)) {
      return null
    }
    cursor = cursor[key]
  }
  return typeof cursor === 'string' && cursor.trim().length > 0 ? cursor.trim() : null
}

function canonicalizePath(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) {
    return ''
  }
  const uncPrefix = trimmed.startsWith('\\\\') || trimmed.startsWith('//') ? '//' : ''
  const body = (uncPrefix ? trimmed.slice(2) : trimmed).replaceAll('\\', '/').replace(/\/+/g, '/')
  const normalized = uncPrefix + body
  const driveNormalized = /^[A-Za-z]:\//.test(normalized)
    ? `${normalized[0]!.toLowerCase()}${normalized.slice(1)}`
    : normalized
  if (driveNormalized.length > 1 && !/^[a-z]:\/$/.test(driveNormalized) && driveNormalized.endsWith('/')) {
    return driveNormalized.slice(0, -1)
  }
  return driveNormalized
}

function canonicalizeUrlTarget(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) {
    return null
  }
  try {
    const parsed = new URL(trimmed)
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${parsed.pathname}${parsed.search}`
  } catch {
    return trimmed.toLowerCase()
  }
}

function canonicalizeJsonValue(value: unknown, depth = 0): string | null {
  if (depth > 6) {
    return null
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'number') {
    return JSON.stringify(value)
  }
  if (typeof value === 'string') {
    return JSON.stringify(value.trim())
  }
  if (Array.isArray(value)) {
    const parts: string[] = []
    for (const item of value) {
      const encoded = canonicalizeJsonValue(item, depth + 1)
      if (encoded === null) {
        return null
      }
      parts.push(encoded)
    }
    return `[${parts.join(',')}]`
  }
  if (isRecord(value)) {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    const parts: string[] = []
    for (const [k, v] of entries) {
      const encoded = canonicalizeJsonValue(v, depth + 1)
      if (encoded === null) {
        return null
      }
      parts.push(`${JSON.stringify(k)}:${encoded}`)
    }
    return `{${parts.join(',')}}`
  }
  return null
}

function extractLocationPaths(toolCall: Record<string, unknown>): string[] {
  const paths = new Set<string>()
  if (Array.isArray(toolCall.locations)) {
    for (const loc of toolCall.locations) {
      if (isRecord(loc) && typeof loc.path === 'string') {
        const canonical = canonicalizePath(loc.path)
        if (canonical) {
          paths.add(canonical)
        }
      }
    }
  }
  if (Array.isArray(toolCall.content)) {
    for (const item of toolCall.content) {
      if (isRecord(item) && item.type === 'diff' && typeof item.path === 'string') {
        const canonical = canonicalizePath(item.path)
        if (canonical) {
          paths.add(canonical)
        }
      }
    }
  }
  return [...paths].sort()
}

function extractFieldTargets(
  rawInput: unknown,
  keys: readonly string[],
  normalizer: (raw: string) => string | null
): Record<string, string> {
  const result: Record<string, string> = {}
  if (!isRecord(rawInput)) {
    return result
  }
  for (const key of keys) {
    const value = rawInput[key]
    if (typeof value === 'string' && value.trim().length > 0) {
      const normalized = normalizer(value)
      if (normalized) {
        result[key] = normalized
      }
    }
  }
  return result
}

function isUnsafeShellCommand(command: string): boolean {
  if (!command || COMPLEX_SHELL_OPERATOR_RE.test(command)) {
    return true
  }
  const firstToken = command.split(/\s+/, 1)[0]?.replace(/^["']|["']$/g, '') ?? ''
  if (!firstToken || ENV_ASSIGNMENT_PREFIX_RE.test(firstToken)) {
    return true
  }
  const baseCommand = firstToken.replaceAll('\\', '/').split('/').pop()?.toLowerCase() ?? ''
  return !baseCommand || DESTRUCTIVE_OR_WRAPPER_SHELL_COMMANDS.has(baseCommand)
}

function deriveExecuteGrantKey(
  sessionId: string,
  toolId: string,
  toolCall: Record<string, unknown>,
  locations: readonly string[]
): string | null {
  const rawInput = toolCall.rawInput
  let command: string | null = null
  let cwdScope = ''
  let extraCanonical: string | null = null

  if (typeof rawInput === 'string' && rawInput.trim().length > 0) {
    command = rawInput.trim()
  } else if (isRecord(rawInput)) {
    let usedCommandKey: string | null = null
    for (const key of COMMAND_KEYS) {
      if (typeof rawInput[key] === 'string' && rawInput[key].trim().length > 0) {
        command = rawInput[key].trim()
        usedCommandKey = key
        break
      }
    }
    let usedCwdKey: string | null = null
    for (const key of CWD_KEYS) {
      if (typeof rawInput[key] === 'string' && rawInput[key].trim().length > 0) {
        cwdScope = canonicalizePath(rawInput[key])
        usedCwdKey = key
        break
      }
    }
    const extra: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(rawInput)) {
      if (k !== usedCommandKey && k !== usedCwdKey && v !== undefined) {
        extra[k] = v
      }
    }
    if (Object.keys(extra).length > 0) {
      const encoded = canonicalizeJsonValue(extra)
      if (encoded === null) {
        return null
      }
      extraCanonical = encoded
    }
  }

  if (!command || isUnsafeShellCommand(command)) {
    return null
  }
  if (!cwdScope && locations.length > 0) {
    cwdScope = locations[0]!
  }
  return JSON.stringify(['acp', sessionId, 'execute', toolId, cwdScope || '.', command, extraCanonical])
}

/**
 * Derives a strictly scoped permission grant key for an external ACP request, or returns `null`
 * (fail closed — never cached session-wide) when the request is destructive, invokes complex shell
 * operators/chaining/redirection, or lacks unambiguous tool + target identity (W0-05).
 */
export function deriveAcpPermissionGrantKey(request: RequestPermissionRequest): string | null {
  const sessionId = typeof request.sessionId === 'string' ? request.sessionId.trim() : ''
  const toolCall = request.toolCall as Record<string, unknown>
  const explicitName =
    readNestedString(toolCall, 'name') ??
    readNestedString(toolCall, '_meta', 'goose', 'toolCall', 'toolName') ??
    readNestedString(toolCall, '_meta', 'claudeCode', 'toolName') ??
    readNestedString(toolCall, '_meta', 'toolName')
  const kind = readNestedString(toolCall, 'kind')?.toLowerCase() ?? null
  const nameLower = explicitName?.toLowerCase() ?? ''
  const locations = extractLocationPaths(toolCall)

  if (!nameLower && (!kind || kind === 'other')) {
    return null
  }
  const toolId = nameLower || `kind:${kind}`

  if (kind === 'delete' || (nameLower && DELETE_TOOL_NAME_RE.test(nameLower))) {
    return null
  }
  if (kind === 'execute' || (nameLower && SHELL_TOOL_NAME_RE.test(nameLower))) {
    return deriveExecuteGrantKey(sessionId, toolId, toolCall, locations)
  }
  if (kind === 'edit' || kind === 'move' || (nameLower && WRITE_TOOL_NAME_RE.test(nameLower))) {
    const fieldTargets = extractFieldTargets(toolCall.rawInput, PATH_KEYS, (raw) => canonicalizePath(raw) || null)
    if (Object.keys(fieldTargets).length === 0 && locations.length === 0) {
      return null
    }
    return JSON.stringify(['acp', sessionId, kind === 'move' ? 'move' : 'edit', toolId, fieldTargets, locations])
  }
  if (kind === 'read' || kind === 'search' || kind === 'fetch') {
    const keys = kind === 'read' ? PATH_KEYS : kind === 'search' ? SEARCH_KEYS : FETCH_KEYS
    const norm =
      kind === 'read'
        ? (raw: string) => canonicalizePath(raw) || null
        : kind === 'search'
          ? (raw: string) => raw.trim() || null
          : canonicalizeUrlTarget
    const fieldTargets = extractFieldTargets(toolCall.rawInput, keys, norm)
    if (Object.keys(fieldTargets).length === 0 && locations.length === 0) {
      return null
    }
    return JSON.stringify(['acp', sessionId, kind, toolId, fieldTargets, locations])
  }
  if (!nameLower) {
    return null
  }
  const rawInput = toolCall.rawInput
  if (isRecord(rawInput)) {
    for (const key of COMMAND_KEYS) {
      if (typeof rawInput[key] === 'string' && isUnsafeShellCommand(rawInput[key].trim())) {
        return null
      }
    }
  }
  const canonicalInput = rawInput !== undefined && rawInput !== null ? canonicalizeJsonValue(rawInput) : null
  const hasMeaningfulInput =
    canonicalInput !== null && canonicalInput !== '{}' && canonicalInput !== '[]' && canonicalInput !== '""'
  if (!hasMeaningfulInput && locations.length === 0) {
    return null
  }
  return JSON.stringify(['acp', sessionId, 'scoped', toolId, hasMeaningfulInput ? canonicalInput : null, locations])
}
