// O(N) line-preserving PEM & vault secret scrubbers and prototype-safe record scrubbers for Pelago grounding.
import type {
  PelagoNumberDifference,
  PelagoSpanAttributeValue
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const PEM_BEGIN_RE = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----/g
const PEM_END_RE = /-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----/g

function countNewlines(text: string): number {
  let count = 0
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      count += 1
    }
  }
  return count
}

/** O(N) linear PEM private-key scrubber covering both complete and truncated-at-EOF PEM blocks while preserving exact line counts. */
export function redactPemBlocksPreservingLines(text: string): string {
  PEM_BEGIN_RE.lastIndex = 0
  let out = ''
  let cursor = 0
  while (cursor < text.length) {
    PEM_BEGIN_RE.lastIndex = cursor
    const begin = PEM_BEGIN_RE.exec(text)
    if (!begin) {
      out += text.slice(cursor)
      break
    }
    out += text.slice(cursor, begin.index)
    const afterBegin = begin.index + begin[0].length
    PEM_END_RE.lastIndex = afterBegin
    const end = PEM_END_RE.exec(text)
    const blockEnd = end ? end.index + end[0].length : text.length
    const nlCount = countNewlines(text.slice(begin.index, blockEnd))
    out += `[REDACTED_PRIVATE_KEY]${'\n'.repeat(nlCount)}`
    cursor = blockEnd
  }
  return out
}

/** Scrubs secrets line-by-line (plus multi-line PEM & multi-line vault secrets preserving newline counts). */
export function scrubSourcePreservingLineNumbers(
  text: string,
  vaultSecrets: readonly string[]
): string {
  let pre = redactPemBlocksPreservingLines(text)
  for (const sec of vaultSecrets) {
    if (sec.includes('\n') && sec.length >= 6 && pre.includes(sec)) {
      pre = pre.split(sec).join(`[REDACTED]${'\n'.repeat(countNewlines(sec))}`)
    }
  }
  return pre
    .split('\n')
    .map((line) => scrubDirectToolText(line, vaultSecrets))
    .join('\n')
}

export function scrubRecordDeep(
  rec: Record<string, unknown>,
  vaultSecrets: readonly string[],
  depth = 0
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (depth > 6) {
    return out
  }
  let count = 0
  for (const [k, v] of Object.entries(rec)) {
    if (count >= 100 || FORBIDDEN_KEYS.has(k)) {
      continue
    }
    const cleanKey = scrubDirectToolText(k, vaultSecrets)
    if (FORBIDDEN_KEYS.has(cleanKey)) {
      continue
    }
    Object.defineProperty(out, cleanKey, {
      value: scrubUnknownDeep(v, vaultSecrets, depth + 1),
      enumerable: true,
      writable: true,
      configurable: true
    })
    count += 1
  }
  return out
}

function scrubUnknownDeep(value: unknown, vaultSecrets: readonly string[], depth = 0): unknown {
  if (depth > 6 || value === null || value === undefined) {
    return value
  }
  if (typeof value === 'string') {
    return scrubDirectToolText(value, vaultSecrets)
  }
  if (typeof value !== 'object') {
    return value
  }
  if (Array.isArray(value)) {
    return value.slice(0, 200).map((item) => scrubUnknownDeep(item, vaultSecrets, depth + 1))
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified non-null non-array object.
  return scrubRecordDeep(value as Record<string, unknown>, vaultSecrets, depth)
}

export function scrubSpanAttributes(
  attrs: Record<string, PelagoSpanAttributeValue> | undefined,
  vaultSecrets: readonly string[]
): Record<string, PelagoSpanAttributeValue> | undefined {
  if (!attrs) {
    return undefined
  }
  const out: Record<string, PelagoSpanAttributeValue> = {}
  for (const [k, v] of Object.entries(attrs)) {
    if (FORBIDDEN_KEYS.has(k)) {
      continue
    }
    const cleanKey = scrubDirectToolText(k, vaultSecrets)
    if (FORBIDDEN_KEYS.has(cleanKey)) {
      continue
    }
    Object.defineProperty(out, cleanKey, {
      value: typeof v === 'string' ? scrubDirectToolText(v, vaultSecrets) : v,
      enumerable: true,
      writable: true,
      configurable: true
    })
  }
  return out
}

export function scrubNumberDifference(
  difference: PelagoNumberDifference,
  vaultSecrets: readonly string[]
): PelagoNumberDifference {
  // A digit run can be as long as the document; the reason only has to name it.
  const scrub = (raw: string | null): string | null =>
    raw === null ? null : scrubDirectToolText(raw, vaultSecrets).slice(0, 60)
  return {
    ...difference,
    claimNumber: scrub(difference.claimNumber),
    sourceNumber: scrub(difference.sourceNumber)
  }
}
