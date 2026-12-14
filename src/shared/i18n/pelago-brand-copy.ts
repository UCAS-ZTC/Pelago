// Zero-ReDoS brand copy sanitizer eliminating residual user-facing "Orca" narratives while keeping technical tokens intact.

// Matches standalone capitalized brand "Orca" (and German genitive "Orcas", e.g. "Orca", "Orca's",
// "Orcas Browser", "non-Orca", "Orca-managed", "Orca 无法...") while excluding technical tokens
// (`orca.yaml`, `~/.orca`, `ORCA_*`, `orcad`, `orca://`), Linear actor mentions (`@Orca`),
// URLs/dotted/Windows paths (`/Orca`, `.Orca`, `\Orca`), and preserved filenames (`Orca.exe`, etc.).
// Uses a leading capture group instead of lookbehind so mobile-web entry bundles stay iOS 15.1-safe.
const BRAND_ORCA_RE =
  /(^|[^A-Za-z0-9_/.:\\@])Orca(s?)(?![A-Za-z0-9_]|(?:\.(?:yaml|exe|app|cmd|log|json|db|dmg)\b))/g
const TYPO_ORCA_YAML_RE = /\bOrca\.yaml\b/g
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const DEFAULT_VALUE_OPTION_KEYS = [
  'defaultValue',
  'defaultValue_zero',
  'defaultValue_one',
  'defaultValue_two',
  'defaultValue_few',
  'defaultValue_many',
  'defaultValue_other'
] as const

export function isPlainCatalogRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function setSafeProperty(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true
  })
}

/** Replaces user-facing "Orca" brand copy with "Pelago" before i18next variable interpolation. */
export function sanitizePelagoBrandCopy(text: string): string {
  if (!text.includes('Orca')) {
    return text
  }
  const normalizedYaml = text.includes('Orca.yaml')
    ? text.replace(TYPO_ORCA_YAML_RE, 'orca.yaml')
    : text
  return normalizedYaml.includes('Orca')
    ? normalizedYaml.replace(BRAND_ORCA_RE, '$1Pelago$2')
    : normalizedYaml
}

/** Sanitizes inline i18next defaultValue* fallback strings without mutating caller options or interpolation values. */
export function sanitizePelagoTranslateOptions<T extends Record<string, unknown>>(
  options: T | undefined
): T | undefined {
  if (!options) {
    return options
  }
  let next: Record<string, unknown> | null = null
  for (const key of DEFAULT_VALUE_OPTION_KEYS) {
    const raw = options[key]
    if (typeof raw === 'string' && raw.includes('Orca')) {
      next ??= { ...options }
      next[key] = sanitizePelagoBrandCopy(raw)
    }
  }
  return (next as T | null) ?? options
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (typeof value === 'string') {
    return sanitizePelagoBrandCopy(value)
  }
  if (!value || typeof value !== 'object') {
    return value
  }
  if (depth <= 0) {
    return Array.isArray(value) ? [] : isPlainCatalogRecord(value) ? {} : undefined
  }
  if (Array.isArray(value)) {
    let out: unknown[] | null = null
    for (let i = 0; i < value.length; i += 1) {
      const entry = value[i]
      const sanitized = sanitizeValue(entry, depth - 1)
      if (sanitized !== entry) {
        out ??= value.slice(0, i)
      }
      if (out) {
        out.push(sanitized)
      }
    }
    return out ?? value
  }
  if (!isPlainCatalogRecord(value)) {
    return value
  }
  return sanitizeCatalogRecord(value, depth)
}

function sanitizeCatalogRecord(
  record: Record<string, unknown>,
  depth: number
): Record<string, unknown> {
  if (depth <= 0 || !isPlainCatalogRecord(record)) {
    return {}
  }
  const entries = Object.entries(record)
  let out: Record<string, unknown> | null = null
  for (let i = 0; i < entries.length; i += 1) {
    const [key, val] = entries[i]!
    if (FORBIDDEN_KEYS.has(key)) {
      if (!out) {
        out = {}
        for (let j = 0; j < i; j += 1) {
          const [prevKey, prevVal] = entries[j]!
          setSafeProperty(out, prevKey, prevVal)
        }
      }
      continue
    }
    const sanitized = sanitizeValue(val, depth - 1)
    if (sanitized !== val && !out) {
      out = {}
      for (let j = 0; j < i; j += 1) {
        const [prevKey, prevVal] = entries[j]!
        setSafeProperty(out, prevKey, prevVal)
      }
    }
    if (out) {
      setSafeProperty(out, key, sanitized)
    }
  }
  return out ?? record
}

/** Returns a sanitized locale catalog with user-facing "Orca" brand strings rewritten to "Pelago". */
export function sanitizePelagoLocaleCatalog(
  catalog: Record<string, unknown>
): Record<string, unknown> {
  return sanitizeCatalogRecord(catalog, 16)
}
