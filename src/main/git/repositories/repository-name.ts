import { basename, resolve } from 'node:path'

function isDegenerateName(name: string): boolean {
  return !name || name === '.' || name === '..'
}

export function getRepoName(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) {
    return ''
  }
  const resolved = resolve(trimmed)
  const raw = basename(resolved)
  const stripped = raw.endsWith('.git') ? raw.slice(0, -4) : raw
  if (!isDegenerateName(stripped)) {
    return stripped
  }
  const fallback = resolved.replace(/[\\/]+$/, '').split(/[\\/]/).findLast(Boolean) ?? ''
  if (!isDegenerateName(fallback)) {
    const cleaned = fallback.endsWith('.git') ? fallback.slice(0, -4) : fallback
    return isDegenerateName(cleaned) ? fallback : cleaned
  }
  return ''
}
