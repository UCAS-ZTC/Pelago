// Session-independent call identity for deduplicating identical pending execution approval sheets.
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'

/** Deterministic JSON with recursively sorted object keys so equivalent arg objects share one key. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value
      .map((item) =>
        item === undefined || typeof item === 'function' || typeof item === 'symbol'
          ? 'null'
          : canonicalJson(item)
      )
      .join(',')}]`
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, val]) => val !== undefined && typeof val !== 'function' && typeof val !== 'symbol')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([key, val]) => `${JSON.stringify(key)}:${canonicalJson(val)}`).join(',')}}`
}

function normalizedShellCwd(launchDirectory: string, cwd: unknown): string {
  const raw = typeof cwd === 'string' && cwd.trim() ? cwd.trim() : '.'
  const full = resolve(launchDirectory, raw).replaceAll('\\', '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? full.toLowerCase() : full
}

/** Canonicalizes call arguments for call-key comparison; normalizes default `run_shell` cwd against `launchDirectory`. */
export function canonicalCallArgs(input: {
  toolName: string
  parsedArgs: Record<string, unknown>
  fallbackArgsJson: string
  launchDirectory: string
}): string {
  try {
    if (input.toolName === 'run_shell') {
      const { cwd, ...rest } = input.parsedArgs
      return canonicalJson({ ...rest, cwd: normalizedShellCwd(input.launchDirectory, cwd) })
    }
    return canonicalJson(input.parsedArgs)
  } catch {
    return input.fallbackArgsJson
  }
}

/** Computes a session-independent SHA-256 key so approve-once only releases calls with identical tool and arguments. */
export function computeExecutionCallKey(input: {
  action: string
  toolIdentity: readonly string[]
  targetPath?: string | null
  argsCanonical: string
  priorSha256?: string | null
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        input.action,
        input.toolIdentity,
        input.targetPath ?? '',
        input.argsCanonical,
        input.priorSha256 ?? ''
      ])
    )
    .digest('hex')
}
