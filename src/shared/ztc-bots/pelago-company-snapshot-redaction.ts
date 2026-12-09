// Secret & local-path scanner and identifier/length-safe redactor for `.pelago.json` company snapshots.
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'

export const PELAGO_SNAPSHOT_MAX_JSON_DEPTH = 24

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

type SecretRule = { kind: PelagoSnapshotSecretKind; pattern: RegExp; redact: (m: string) => string }
const REGEX_SECRET_RULES: readonly SecretRule[] = [
  {
    kind: 'api_key',
    pattern:
      /\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|cli_(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{16,})\b/g,
    redact: () => '[REDACTED_SECRET]'
  },
  {
    kind: 'api_key',
    // Catches bare Telegram tokens AND `/bot<token>/` Bot API URLs, including `-`-terminated and 35+ char tokens.
    pattern:
      /(?<=^|[^A-Za-z0-9_]|(?<![A-Za-z0-9_])bot)\d{6,15}:[A-Za-z0-9_-]{35,}(?![A-Za-z0-9_-])/g,
    redact: () => '[REDACTED_SECRET]'
  },
  {
    kind: 'api_key',
    pattern: /\b(x-api-key|x-webhook-secret)(\s*[:=]\s*["']?)[A-Za-z0-9._~+/=-]{8,}(["']?)/gi,
    redact: (match) => `${match.slice(0, match.search(/[:=]/) + 1)} [REDACTED_SECRET]`
  },
  {
    kind: 'bearer_token',
    pattern: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi,
    redact: () => 'Bearer [REDACTED_SECRET]'
  },
  {
    kind: 'webhook_url',
    // Strictly linear host/query prefixes prevent O(N^2) backtracking on repeated `https://` strings.
    pattern:
      /\bhttps?:\/\/(?:[^\s"'<>/@]+@)?(?:hooks\.slack\.com\/services\/[^\s"'<>]+|discord(?:app)?\.com\/api\/webhooks\/[^\s"'<>]+|open\.(?:feishu|larksuite)\.com\/open-apis\/bot\/v2\/hook\/[^\s"'<>]+|oapi\.dingtalk\.com\/robot\/send\?[^\s"'<>/?#]*access_token=[^\s"'<>]+|[a-z0-9.-]*webhook\.office\.com\/webhookb2\/[^\s"'<>]+)/gi,
    redact: () => 'https://[REDACTED_WEBHOOK]'
  },
  {
    kind: 'webhook_url',
    pattern:
      /([?&](?:token|api_key|apikey|access_token|secret|webhook_secret|key)=)(?!\[REDACTED\])[^&#\s"'<>]{6,}/gi,
    redact: (match) => `${match.slice(0, match.indexOf('=') + 1)}[REDACTED]`
  },
  {
    kind: 'credentialed_url',
    pattern: /\b(https?|wss?|ftp):\/\/[^/\s:@]+:[^/\s@]+@/gi,
    redact: (match) => `${match.slice(0, match.indexOf('://'))}://[REDACTED]@`
  },
  {
    kind: 'home_path',
    pattern:
      /(?:[A-Za-z]:[\\/]Users[\\/][^\\/\s"'`<>|]+|\/mnt\/[A-Za-z]\/Users\/[^/\s"'`<>|]+|\/(?:Users|home)\/[^/\s"'`<>|]+)/g,
    redact: () => '<HOME>'
  }
]

const MASK_BY_KIND: Partial<Record<PelagoSnapshotSecretKind, string>> = {
  private_key: '-----BEGIN …PRIVATE KEY-----',
  home_path: '<HOME>/…',
  webhook_url: 'https://…[webhook-token]',
  credentialed_url: 'scheme://***:***@'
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

const STRICT_IDENTIFIER_PATH =
  /(?:^departments\[\d+\]\.(?:deptId|parentDeptId)$|^eventRules\[\d+\]\.(?:id|eventTypes\[\d+\]|routes\[\d+\]\.id|routes\[\d+\]\.action\.(?:eventType|emitResultEventType))$|^modelFabricProviders\[\d+\]\.(?:id|baseUrl)$|^modelFabricRouteGroups\[\d+\]\.(?:id|targets\[\d+\]\.providerId)$|^(?:companyModelPolicy|departments\[\d+\]\.modelPolicy)\.(?:tierChains|specialtyChains)\.[^.[]+\[\d+\]\.providerId$)/

const MAX_LEN_RULES: readonly [RegExp, number][] = [
  [/^orgTerminology\.chiefShortLabel$/, 12],
  [
    /^(?:orgTerminology\.(?:chiefLabel|leadLabel|memberLabel|departmentLabel|squadLabel)|departments\[\d+\]\.kindLabel)$/,
    24
  ],
  [
    /^(?:orgTerminology\.ownerLabel|eventRules\[\d+\]\.routes\[\d+\]\.action\.(?:statusTemplate|tags\[\d+\]))$/,
    40
  ],
  [/^(?:orgTerminology\.companyName|departments\[\d+\]\.name)$/, 48],
  [/\.effort$/, 64],
  [
    /^(?:eventRules\[\d+\]\.routes\[\d+\]\.action\.(?:cardId|seriesName)|modelFabricProviders\[\d+\]\.(?:label|models\[\d+\]\.displayName)|modelFabricRouteGroups\[\d+\]\.label)$/,
    80
  ],
  [
    /^(?:modelCatalogOverrides\[\d+\]\.note|eventRules\[\d+\]\.name|eventRules\[\d+\]\.routes\[\d+\]\.(?:name|action\.(?:botId|ownerBotId|automationId)))$/,
    120
  ],
  [/^eventRules\[\d+\]\.routes\[\d+\]\.action\.titleTemplate$/, 160],
  [/^eventRules\[\d+\]\.routes\[\d+\]\.action\.(?:subtitleTemplate|subjectTemplate)$/, 240],
  [
    /^(?:modelCatalogOverrides\[\d+\]\.pattern|modelFabricProviders\[\d+\]\.models\[\d+\]\.id|modelFabricRouteGroups\[\d+\]\.targets\[\d+\]\.modelId)$/,
    256
  ],
  [/^eventRules\[\d+\]\.(?:description|routes\[\d+\]\.action\.cwd)$/, 500],
  [/\.model$/, 512],
  [/^eventRules\[\d+\]\.routes\[\d+\]\.action\.command$/, 2_000],
  [/^(?:departments\[\d+\]\.charter|eventRules\[\d+\]\.routes\[\d+\]\.action\.messageTemplate)$/, 4_000],
  [/^eventRules\[\d+\]\.routes\[\d+\]\.action\.promptTemplate$/, 8_000],
  [/^eventRules\[\d+\]\.routes\[\d+\]\.action\.markdownTemplate$/, 20_000],
  [/^shared(?:Soul|Memory)$/, 100_000],
  [/^departments\[\d+\]\.memory$/, 120_000]
]

function redactFieldString(value: string, fieldPath: string): string {
  if (STRICT_IDENTIFIER_PATH.test(fieldPath)) {
    return value
  }
  const out = redactStringSnapshotSecrets(value)
  if (out === value) {
    return out
  }
  for (const [pattern, maxLen] of MAX_LEN_RULES) {
    if (pattern.test(fieldPath) && out.length > maxLen) {
      return sliceAtCodeUnitLimit(out, maxLen)
    }
  }
  return out
}

function walkScan(
  node: unknown,
  path: string,
  out: PelagoSnapshotSecretFinding[],
  depth = 0
): void {
  if (depth > PELAGO_SNAPSHOT_MAX_JSON_DEPTH || out.length >= 60 || node == null) {
    return
  }
  if (typeof node === 'string') {
    if (STRICT_IDENTIFIER_PATH.test(path)) {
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
      walkScan(node[i], `${path}[${i}]`, out, depth + 1)
    }
    return
  }
  if (typeof node === 'object') {
    for (const [key, val] of Object.entries(node)) {
      walkScan(val, path ? `${path}.${key}` : key, out, depth + 1)
    }
  }
}

export function scanPelagoSnapshotSecrets(snapshot: unknown): PelagoSnapshotSecretFinding[] {
  const findings: PelagoSnapshotSecretFinding[] = []
  walkScan(snapshot, '', findings)
  return findings
}

const POISONED_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function walkRedact(node: unknown, path: string, depth = 0): unknown {
  if (depth > PELAGO_SNAPSHOT_MAX_JSON_DEPTH || node == null) {
    return node
  }
  if (typeof node === 'string') {
    return redactFieldString(node, path)
  }
  if (Array.isArray(node)) {
    return node.map((item, idx) => walkRedact(item, `${path}[${idx}]`, depth + 1))
  }
  if (typeof node === 'object') {
    const out: Record<string, unknown> = {}
    for (const key of Object.getOwnPropertyNames(node)) {
      if (POISONED_KEYS.has(key)) {
        continue
      }
      const val = Object.getOwnPropertyDescriptor(node, key)?.value
      Object.defineProperty(out, key, {
        value: walkRedact(val, path ? `${path}.${key}` : key, depth + 1),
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

/** Fail-closed guard rejecting prototype-pollution keys and JSON trees nested past PELAGO_SNAPSHOT_MAX_JSON_DEPTH. */
export function hasForbiddenJsonKey(node: unknown, depth = 0): boolean {
  if (depth > PELAGO_SNAPSHOT_MAX_JSON_DEPTH) {
    return true
  }
  if (node === null || typeof node !== 'object') {
    return false
  }
  return Array.isArray(node)
    ? node.some((item) => hasForbiddenJsonKey(item, depth + 1))
    : Object.getOwnPropertyNames(node).some(
        (k) =>
          POISONED_KEYS.has(k) ||
          hasForbiddenJsonKey(Object.getOwnPropertyDescriptor(node, k)?.value, depth + 1)
      )
}
