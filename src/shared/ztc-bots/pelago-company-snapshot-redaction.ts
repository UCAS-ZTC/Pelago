// Secret & local-path scanner and identifier/length-safe redactor for `.pelago.json` & `.pelago-pipeline.json`.
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'
import {
  PELAGO_SNAPSHOT_MAX_JSON_DEPTH,
  POISONED_SNAPSHOT_KEYS
} from './pelago-company-snapshot-json-guard'
import {
  MASK_BY_KIND,
  MAX_LEN_RULES,
  REGEX_SECRET_RULES,
  STRICT_IDENTIFIER_PATH,
  isSecretMapLeafValue
} from './pelago-company-snapshot-redaction-rules'

export {
  hasForbiddenJsonKey,
  PELAGO_SNAPSHOT_MAX_JSON_DEPTH
} from './pelago-company-snapshot-json-guard'

export type PelagoSnapshotSecretKind =
  | 'api_key'
  | 'private_key'
  | 'bearer_token'
  | 'webhook_url'
  | 'credentialed_url'
  | 'home_path'

export type PelagoSnapshotSecretFinding = {
  path: string
  kind: PelagoSnapshotSecretKind
  maskedPreview: string
  offset: number
}

const PEM_BEGIN_RE = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----/g
const PEM_END_RE = /-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----/g

function findPemRanges(value: string): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = []
  let cursor = 0
  let noMoreEnds = false
  while (cursor < value.length) {
    PEM_BEGIN_RE.lastIndex = cursor
    const begin = PEM_BEGIN_RE.exec(value)
    if (!begin) {
      break
    }
    const afterBegin = begin.index + begin[0].length
    let rangeEnd = afterBegin
    if (!noMoreEnds) {
      PEM_END_RE.lastIndex = afterBegin
      const end = PEM_END_RE.exec(value)
      if (end) {
        rangeEnd = end.index + end[0].length
      } else {
        // Avoid re-scanning to EOF on every remaining unmatched BEGIN header (O(N) guarantee).
        noMoreEnds = true
      }
    }
    ranges.push({ start: begin.index, end: rangeEnd })
    cursor = rangeEnd
  }
  return ranges
}

function redactPemBlocks(value: string): string {
  const ranges = findPemRanges(value)
  if (ranges.length === 0) {
    return value
  }
  let prev = 0
  const parts = ranges.map((r) => {
    const seg = `${value.slice(prev, r.start)}[REDACTED_PRIVATE_KEY]`
    prev = r.end
    return seg
  })
  return `${parts.join('')}${value.slice(prev)}`
}

function maskMatch(kind: PelagoSnapshotSecretKind, raw: string): string {
  return MASK_BY_KIND[kind] ?? (raw.length <= 8 ? '***' : `${raw.slice(0, 4)}…${raw.slice(-2)}`)
}

export function scanStringForSnapshotSecrets(
  value: string,
  fieldPath: string
): PelagoSnapshotSecretFinding[] {
  const findings: PelagoSnapshotSecretFinding[] = []
  const seen = new Set<string>()
  for (const range of findPemRanges(value)) {
    findings.push({
      path: fieldPath,
      kind: 'private_key',
      maskedPreview: maskMatch('private_key', ''),
      offset: range.start
    })
    if (findings.length >= 40) {
      return findings
    }
  }
  for (const rule of REGEX_SECRET_RULES) {
    rule.pattern.lastIndex = 0
    for (const match of value.matchAll(rule.pattern)) {
      const raw = match[0]
      if (!raw) {
        continue
      }
      const offset = match.index ?? 0
      const dedupeKey = `${fieldPath}:${rule.kind}:${offset}`
      if (seen.has(dedupeKey)) {
        continue
      }
      seen.add(dedupeKey)
      findings.push({
        path: fieldPath,
        kind: rule.kind,
        maskedPreview: maskMatch(rule.kind, raw),
        offset
      })
      if (findings.length >= 40) {
        return findings
      }
    }
  }
  return findings
}

export function redactStringSnapshotSecrets(value: string): string {
  let out = redactPemBlocks(value)
  for (const rule of REGEX_SECRET_RULES) {
    rule.pattern.lastIndex = 0
    out = out.replace(rule.pattern, rule.redact)
  }
  return out
}

function clampFieldLength(value: string, fieldPath: string): string {
  for (const [pattern, maxLen] of MAX_LEN_RULES) {
    if (pattern.test(fieldPath) && value.length > maxLen) {
      return sliceAtCodeUnitLimit(value, maxLen)
    }
  }
  return value
}

function redactFieldString(value: string, fieldPath: string, keyName: string): string {
  if (STRICT_IDENTIFIER_PATH.test(fieldPath)) {
    return value
  }
  if (isSecretMapLeafValue(fieldPath, keyName, value)) {
    return '[REDACTED_SECRET]'
  }
  const out = redactStringSnapshotSecrets(value)
  return out === value ? out : clampFieldLength(out, fieldPath)
}

function walkScan(
  node: unknown,
  path: string,
  out: PelagoSnapshotSecretFinding[],
  depth = 0,
  keyName = ''
): void {
  if (depth > PELAGO_SNAPSHOT_MAX_JSON_DEPTH || out.length >= 60 || node == null) {
    return
  }
  if (typeof node === 'string') {
    if (STRICT_IDENTIFIER_PATH.test(path)) {
      return
    }
    if (isSecretMapLeafValue(path, keyName, node)) {
      out.push({
        path,
        kind: 'api_key',
        maskedPreview: maskMatch('api_key', node),
        offset: 0
      })
      return
    }
    for (const item of scanStringForSnapshotSecrets(node, path)) {
      if (out.length >= 60) {
        break
      }
      out.push(item)
    }
    return
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      walkScan(node[i], `${path}[${i}]`, out, depth + 1, '')
    }
    return
  }
  if (typeof node === 'object') {
    for (const [key, val] of Object.entries(node)) {
      walkScan(val, path ? `${path}.${key}` : key, out, depth + 1, key)
    }
  }
}

export function scanPelagoSnapshotSecrets(snapshot: unknown): PelagoSnapshotSecretFinding[] {
  const findings: PelagoSnapshotSecretFinding[] = []
  walkScan(snapshot, '', findings)
  return findings
}

function walkRedact(node: unknown, path: string, depth = 0, keyName = ''): unknown {
  if (depth > PELAGO_SNAPSHOT_MAX_JSON_DEPTH || node == null) {
    return node
  }
  if (typeof node === 'string') {
    return redactFieldString(node, path, keyName)
  }
  if (Array.isArray(node)) {
    return node.map((item, idx) => walkRedact(item, `${path}[${idx}]`, depth + 1, ''))
  }
  if (typeof node === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.getOwnPropertyNames(node)) {
      if (POISONED_SNAPSHOT_KEYS.has(key)) {
        continue
      }
      const val = Object.getOwnPropertyDescriptor(node, key)?.value
      Object.defineProperty(out, key, {
        value: walkRedact(val, path ? `${path}.${key}` : key, depth + 1, key),
        enumerable: true,
        writable: true,
        configurable: true
      })
    }
    return out
  }
  return node
}

export const redactUnknownSnapshotTree = (node: unknown): unknown => walkRedact(node, '')
