// Zero-ReDoS brand and terminology sanitizer eliminating residual user-facing "Orca",
// "Model Fabric", and "Magpie" narratives while keeping technical tokens intact.
// Never uses regex lookbehind so mobile-web entry bundles stay iOS 15.1-safe.
import { maskProtectedTechnicalSpans, restoreMaskedSpans } from './pelago-brand-span-mask'

const BRAND_ORCA_RE =
  /(^|[^A-Za-z0-9_/.:\\@])Orca(s?)(?![A-Za-z0-9_]|(?:\.(?:yaml|exe|app|cmd|log|json|db|dmg)\b))/g

// Pass 2: Model routing terminology (ASCII-safe \uXXXX escapes in regex literals).
// Boundary-guarded like BRAND_ORCA_RE so paths, slash IDs, and binaries stay intact.
const MODEL_FABRIC_RE =
  /(^|[^A-Za-z0-9_/.:\\@])Model Fabric(?![A-Za-z0-9_/]|(?:\.(?:yaml|exe|app|cmd|log|json|db|dmg)\b))/g
const ZH_MODEL_FABRIC_RE = /\u6a21\u578b(?:\u7ec7[\u7f51\u7269]|\u7e54[\u7db2\u7269])/g
const ZH_LOCAL_MAGPIE_RE = /\u672c\u5730\s*Magpie\b/gi
const ZH_HANT_LOCAL_MAGPIE_RE = /\u672c\u6a5f\s*Magpie\b/gi
const LOCAL_MAGPIE_RE =
  /(^|[^A-Za-z0-9_/.:\\@])[Ll]ocal\s+Magpie(?![A-Za-z0-9_/]|(?:\.(?:yaml|exe|app|cmd|log|json|db|dmg)\b))/g
const STANDALONE_MAGPIE_RE =
  /(^|[^A-Za-z0-9_/.:\\@])Magpie(?![A-Za-z0-9_/]|(?:\.(?:yaml|exe|app|cmd|log|json|db|dmg)\b))/g

// Pass 3: Lowercase `orca <root>` or `orca --help|--version|-h|-v` invocations (never `ENV=orca ...`).
const CLI_ORCA_INVOCATION_RE =
  /(^|[^A-Za-z0-9_/.:\\@=-])orca([ \t]+)(--help|--version|-h|-v|<command>|[a-z][a-z0-9-]*)(?=$|[^A-Za-z0-9_-])/g
const ALWAYS_REWRITTEN_CLI_FOLLOWERS = new Set(['--help', '--version', '-h', '-v', '<command>'])
const CLI_AMBIGUOUS_IS_AFTER_RE = /^(?:[ \t]+-|[`)'"\r\n]|$)/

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

export type SanitizePelagoUserTextOptions = {
  cliCommand?: string
  knownCliRoots?: ReadonlySet<string>
}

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

function hasCandidateTerm(text: string, hasCliCommand: boolean): boolean {
  return (
    text.includes('Orca') ||
    text.includes('Model Fabric') ||
    text.includes('Magpie') ||
    text.includes('magpie') ||
    text.includes('\u6a21\u578b\u7ec7') ||
    text.includes('\u6a21\u578b\u7e54') ||
    text.includes('\u672c\u5730') ||
    text.includes('\u672c\u6a5f') ||
    (hasCliCommand && text.includes('orca'))
  )
}

/**
 * Sanitizes user-visible text across all three passes while keeping protected technical tokens intact:
 * Pass 1: Orca/Orcas -> Pelago/Pelagos
 * Pass 2: Model Fabric / Magpie / Chinese equivalents -> Model Routing Center / 模型路由中心
 * Pass 3 (optional): lowercase `orca <knownRoot|--help|--version|-h|-v>` -> `${cliCommand} ...`
 */
export function sanitizePelagoUserText(
  text: string,
  options?: SanitizePelagoUserTextOptions
): string {
  const cliCommand = options?.cliCommand?.trim() || undefined
  if (!hasCandidateTerm(text, Boolean(cliCommand))) {
    return text
  }
  const { masked, spans, open, close } = maskProtectedTechnicalSpans(text)
  let out = masked
  if (out.includes('Orca')) {
    out = out.replace(BRAND_ORCA_RE, '$1Pelago$2')
  }
  if (out.includes('Model Fabric')) {
    out = out.replace(MODEL_FABRIC_RE, '$1Model Routing Center')
  }
  if (out.includes('\u6a21\u578b\u7ec7') || out.includes('\u6a21\u578b\u7e54')) {
    out = out.replace(ZH_MODEL_FABRIC_RE, '\u6a21\u578b\u8def\u7531\u4e2d\u5fc3')
  }
  if (out.includes('\u672c\u5730')) {
    out = out.replace(
      ZH_LOCAL_MAGPIE_RE,
      '\u6a21\u578b\u8def\u7531\u4e2d\u5fc3\uff08\u672c\u5730\uff09'
    )
  }
  if (out.includes('\u672c\u6a5f')) {
    out = out.replace(
      ZH_HANT_LOCAL_MAGPIE_RE,
      '\u6a21\u578b\u8def\u7531\u4e2d\u5fc3\uff08\u672c\u6a5f\uff09'
    )
  }
  if (out.includes('Magpie')) {
    out = out
      .replace(LOCAL_MAGPIE_RE, '$1Model Routing Center (Local)')
      .replace(STANDALONE_MAGPIE_RE, '$1Model Routing Center')
  }
  if (cliCommand && out.includes('orca')) {
    const knownRoots = options?.knownCliRoots
    out = out.replace(
      CLI_ORCA_INVOCATION_RE,
      (full, prefix: string, spaces: string, follower: string, offset: number, source: string) => {
        if (follower === 'is' && !CLI_AMBIGUOUS_IS_AFTER_RE.test(source.slice(offset + full.length))) {
          return full
        }
        return ALWAYS_REWRITTEN_CLI_FOLLOWERS.has(follower) || knownRoots?.has(follower)
          ? `${prefix}${cliCommand}${spaces}${follower}`
          : full
      }
    )
  }
  return restoreMaskedSpans(out, spans, open, close)
}

/** Replaces user-facing "Orca", "Model Fabric", and "Magpie" copy before i18next variable interpolation. */
export function sanitizePelagoBrandCopy(text: string): string {
  return sanitizePelagoUserText(text)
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
    if (typeof raw === 'string') {
      const sanitized = sanitizePelagoUserText(raw)
      if (sanitized !== raw) {
        next ??= { ...options }
        next[key] = sanitized
      }
    }
  }
  return (next as T | null) ?? options
}

/** Sanitizes `data.nextSteps` string arrays on RPC/CLI error payloads without mutating other keys or inputs. */
export function sanitizeErrorDataNextSteps(
  data: unknown,
  sanitize: (text: string) => string = sanitizePelagoUserText
): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return data
  }
  const record = data as Record<string, unknown>
  if (!Array.isArray(record.nextSteps)) {
    return data
  }
  let changed = false
  const nextSteps = record.nextSteps.map((step) => {
    if (typeof step !== 'string') {
      return step
    }
    const sanitized = sanitize(step)
    if (sanitized !== step) {
      changed = true
    }
    return sanitized
  })
  return changed ? { ...record, nextSteps } : data
}

/** Builds a sanitized `{ code, message, data? }` RPC error payload without mutating `code` or unrelated fields. */
export function sanitizePelagoErrorPayload(
  code: string,
  message: string,
  data?: unknown
): { code: string; message: string; data?: unknown } {
  const sanitizedMessage = sanitizePelagoUserText(message)
  const sanitizedData = sanitizeErrorDataNextSteps(data, sanitizePelagoUserText)
  return sanitizedData === undefined
    ? { code, message: sanitizedMessage }
    : { code, message: sanitizedMessage, data: sanitizedData }
}

/** Sanitizes native dialog title, message, detail, and button labels without mutating caller options. */
export function sanitizePelagoDialogOptions<
  T extends { title?: string; message: string; detail?: string; buttons?: string[] }
>(options: T): T {
  return {
    ...options,
    ...(options.title !== undefined ? { title: sanitizePelagoUserText(options.title) } : {}),
    message: sanitizePelagoUserText(options.message),
    ...(options.detail !== undefined ? { detail: sanitizePelagoUserText(options.detail) } : {}),
    ...(options.buttons !== undefined
      ? { buttons: options.buttons.map((button) => sanitizePelagoUserText(button)) }
      : {})
  }
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (typeof value === 'string') {
    return sanitizePelagoUserText(value)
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

/** Returns a sanitized locale catalog with user-facing brand and model-routing terminology rewritten. */
export function sanitizePelagoLocaleCatalog(
  catalog: Record<string, unknown>
): Record<string, unknown> {
  return sanitizeCatalogRecord(catalog, 16)
}
