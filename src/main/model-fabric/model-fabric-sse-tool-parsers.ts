// Pure 100% ASCII-safe parsers for leaked DeepSeek DSML / special-token and Qwen XML/JSON tool calls (W1-02).
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'
import {
  buildDsmlTagPattern,
  LEAK_BARS_PATTERN,
  LEAK_CLOSE_PATTERN,
  LEAK_OPEN_PATTERN,
  LEAK_SEP_PATTERN,
  TOOL_CALL_CLOSE_END_RE,
  TOOL_CALL_OPEN_RE,
  type LeakedBlockKind
} from './model-fabric-sse-tool-scanners'

export type RecoveredLeakedToolCall = {
  name: string
  argsJson: string
}

const DSML_INVOKE_RE = new RegExp(
  `${buildDsmlTagPattern(false, 'invoke')}\\s+name\\s*=\\s*(?:"([^"]*)"|'([^']*)')\\s*${LEAK_CLOSE_PATTERN}([\\s\\S]*?)${buildDsmlTagPattern(true, 'invoke')}\\s*${LEAK_CLOSE_PATTERN}`,
  'g'
)
const DSML_PARAM_RE = new RegExp(
  `${buildDsmlTagPattern(false, 'parameter')}\\s+name\\s*=\\s*(?:"([^"]*)"|'([^']*)')([^>\\uFF1E]*)${LEAK_CLOSE_PATTERN}([\\s\\S]*?)${buildDsmlTagPattern(true, 'parameter')}\\s*${LEAK_CLOSE_PATTERN}`,
  'g'
)
const DSML_WRAPPER_PARAM_RE = new RegExp(
  `(${buildDsmlTagPattern(false, 'parameter')}\\s+name\\s*=\\s*(?:"[^"]*"|'[^']*')[^>\\uFF1E]*${LEAK_CLOSE_PATTERN}\\s*)${buildDsmlTagPattern(false, 'parameter')}`
)
const STRING_ATTR_RE = /string\s*=\s*["'](true|false)["']/
const DS_TOKEN_CALL_RE = new RegExp(
  `${LEAK_OPEN_PATTERN}\\s*${LEAK_BARS_PATTERN}\\s*tool${LEAK_SEP_PATTERN}call${LEAK_SEP_PATTERN}begin\\s*${LEAK_BARS_PATTERN}\\s*${LEAK_CLOSE_PATTERN}\\s*(?:function\\s*)?${LEAK_OPEN_PATTERN}\\s*${LEAK_BARS_PATTERN}\\s*tool${LEAK_SEP_PATTERN}sep\\s*${LEAK_BARS_PATTERN}\\s*${LEAK_CLOSE_PATTERN}\\s*([^\\s<\\uFF1C\`]+)([\\s\\S]*?)${LEAK_OPEN_PATTERN}\\s*${LEAK_BARS_PATTERN}\\s*tool${LEAK_SEP_PATTERN}call${LEAK_SEP_PATTERN}end\\s*${LEAK_BARS_PATTERN}\\s*${LEAK_CLOSE_PATTERN}`,
  'g'
)
const QWEN_FUNC_RE = new RegExp(
  `${LEAK_OPEN_PATTERN}\\s*function(?:\\s*=\\s*([^>\\uFF1E\\s]+)|\\s+name\\s*=\\s*(?:"([^"]*)"|'([^']*)'))\\s*${LEAK_CLOSE_PATTERN}([\\s\\S]*?)${LEAK_OPEN_PATTERN}\\s*/\\s*function\\s*${LEAK_CLOSE_PATTERN}`,
  'gi'
)
const QWEN_PARAM_RE = new RegExp(
  `${LEAK_OPEN_PATTERN}\\s*parameter(?:\\s*=\\s*([^>\\uFF1E\\s]+)|\\s+name\\s*=\\s*(?:"([^"]*)"|'([^']*)'))\\s*${LEAK_CLOSE_PATTERN}([\\s\\S]*?)${LEAK_OPEN_PATTERN}\\s*/\\s*parameter\\s*${LEAK_CLOSE_PATTERN}`,
  'gi'
)
const CODE_FENCE_RE = /^```(?:json|jsonc|json5)?[ \t]*\r?\n([\s\S]*?)\r?\n?```$/i
const VALID_TOOL_NAME_RE = /^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/

const isProtoKey = (k: string): boolean =>
  k === '__proto__' || k === 'constructor' || k === 'prototype'

function stripOuterSingleNewlines(raw: string): string {
  let s = raw
  if (s.startsWith('\r\n')) {
    s = s.slice(2)
  } else if (s.startsWith('\n')) {
    s = s.slice(1)
  }
  if (s.endsWith('\r\n')) {
    s = s.slice(0, -2)
  } else if (s.endsWith('\n')) {
    s = s.slice(0, -1)
  }
  return s
}

function parseJsonObjectSafe(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim()
  const fenced = CODE_FENCE_RE.exec(trimmed)
  const body = fenced ? fenced[1]!.trim() : trimmed
  try {
    const parsed: unknown = JSON.parse(body)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || hasForbiddenJsonKey(parsed)) {
      return null
    }
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

function parseJsonAnySafe(raw: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = raw.trim()
  const fenced = CODE_FENCE_RE.exec(trimmed)
  const body = fenced ? fenced[1]!.trim() : trimmed
  try {
    const value: unknown = JSON.parse(body)
    return hasForbiddenJsonKey(value) ? { ok: false } : { ok: true, value }
  } catch {
    return { ok: false }
  }
}

function resolveAllowedName(rawName: string, allowedToolNames?: ReadonlySet<string>): string | null {
  const trimmed = rawName.trim()
  if (!trimmed || !VALID_TOOL_NAME_RE.test(trimmed)) {
    return null
  }
  // Fail-closed: require a non-empty declared tool allowlist before recovering text markup into calls.
  if (!allowedToolNames || allowedToolNames.size === 0) {
    return null
  }
  if (allowedToolNames.has(trimmed)) {
    return trimmed
  }
  const lower = trimmed.toLowerCase()
  for (const allowed of allowedToolNames) {
    if (allowed.toLowerCase() === lower) {
      return allowed
    }
  }
  return null
}

function unwrapDsmlParams(body: string): string {
  let cur = body
  for (let depth = 0; depth < 8; depth += 1) {
    const m = DSML_WRAPPER_PARAM_RE.exec(cur)
    if (!m) {
      break
    }
    cur = `${cur.slice(0, m.index)}${cur.slice(m.index + m[1]!.length)}`
  }
  return cur
}

function parseDsmlBlock(block: string, allowedToolNames?: ReadonlySet<string>): RecoveredLeakedToolCall[] {
  const out: RecoveredLeakedToolCall[] = []
  for (const m of block.matchAll(DSML_INVOKE_RE)) {
    const name = resolveAllowedName(m[1] ?? m[2] ?? '', allowedToolNames)
    if (!name) {
      continue
    }
    let args: Record<string, unknown> = {}
    let sawProto = false
    for (const pm of unwrapDsmlParams(m[3] ?? '').matchAll(DSML_PARAM_RE)) {
      const pname = (pm[1] ?? pm[2] ?? '').trim()
      if (!pname) {
        continue
      }
      if (isProtoKey(pname)) {
        sawProto = true
        break
      }
      const rawVal = pm[4] ?? ''
      const sm = STRING_ATTR_RE.exec(pm[3] ?? '')
      let val: unknown = rawVal
      if (sm && sm[1] === 'false') {
        const parsed = parseJsonAnySafe(rawVal)
        val = parsed.ok ? parsed.value : rawVal
      }
      args[pname] = val
    }
    if (sawProto) {
      continue
    }
    const keys = Object.keys(args)
    if (
      keys.length === 1 &&
      keys[0] === 'arguments' &&
      args.arguments &&
      typeof args.arguments === 'object' &&
      !Array.isArray(args.arguments)
    ) {
      args = args.arguments as Record<string, unknown>
    }
    out.push({ name, argsJson: JSON.stringify(args) })
  }
  return out
}

function parseDsTokenBlock(block: string, allowedToolNames?: ReadonlySet<string>): RecoveredLeakedToolCall[] {
  const out: RecoveredLeakedToolCall[] = []
  for (const m of block.matchAll(DS_TOKEN_CALL_RE)) {
    const name = resolveAllowedName(m[1] ?? '', allowedToolNames)
    if (!name) {
      continue
    }
    const body = (m[2] ?? '').trim()
    if (!body) {
      out.push({ name, argsJson: '{}' })
      continue
    }
    const parsed = parseJsonObjectSafe(body)
    if (parsed) {
      out.push({ name, argsJson: JSON.stringify(parsed) })
    }
  }
  return out
}

function extractQwenJsonCall(
  entry: unknown,
  allowedToolNames?: ReadonlySet<string>
): RecoveredLeakedToolCall | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry) || hasForbiddenJsonKey(entry)) {
    return null
  }
  const rec = entry as Record<string, unknown>
  if (typeof rec.name !== 'string') {
    return null
  }
  const name = resolveAllowedName(rec.name, allowedToolNames)
  if (!name) {
    return null
  }
  const rawArgs = rec.arguments !== undefined ? rec.arguments : rec.parameters
  if (rawArgs === undefined || rawArgs === null || rawArgs === '') {
    return { name, argsJson: '{}' }
  }
  if (typeof rawArgs === 'string') {
    const parsed = parseJsonObjectSafe(rawArgs)
    return parsed ? { name, argsJson: JSON.stringify(parsed) } : null
  }
  if (typeof rawArgs === 'object' && !Array.isArray(rawArgs) && !hasForbiddenJsonKey(rawArgs)) {
    return { name, argsJson: JSON.stringify(rawArgs) }
  }
  return null
}

function parseQwenToolCallBlock(
  block: string,
  allowedToolNames?: ReadonlySet<string>
): RecoveredLeakedToolCall[] {
  const inner = block.replace(TOOL_CALL_OPEN_RE, '').replace(TOOL_CALL_CLOSE_END_RE, '')
  const xmlCalls: RecoveredLeakedToolCall[] = []
  for (const fm of inner.matchAll(QWEN_FUNC_RE)) {
    const name = resolveAllowedName(fm[1] ?? fm[2] ?? fm[3] ?? '', allowedToolNames)
    if (!name) {
      continue
    }
    const args: Record<string, unknown> = {}
    let sawProto = false
    for (const pm of (fm[4] ?? '').matchAll(QWEN_PARAM_RE)) {
      const pname = (pm[1] ?? pm[2] ?? pm[3] ?? '').trim()
      if (!pname) {
        continue
      }
      if (isProtoKey(pname)) {
        sawProto = true
        break
      }
      args[pname] = stripOuterSingleNewlines(pm[4] ?? '')
    }
    if (!sawProto) {
      xmlCalls.push({ name, argsJson: JSON.stringify(args) })
    }
  }
  if (xmlCalls.length > 0) {
    return xmlCalls
  }
  const parsed = parseJsonAnySafe(inner)
  if (!parsed.ok) {
    return []
  }
  if (Array.isArray(parsed.value)) {
    return parsed.value
      .map((item) => extractQwenJsonCall(item, allowedToolNames))
      .filter((c): c is RecoveredLeakedToolCall => c !== null)
  }
  const single = extractQwenJsonCall(parsed.value, allowedToolNames)
  return single ? [single] : []
}

export function parseLeakedToolCallBlock(
  kind: LeakedBlockKind,
  block: string,
  allowedToolNames?: ReadonlySet<string>
): RecoveredLeakedToolCall[] {
  if (kind === 'dsml' || kind === 'dsml-invoke') {
    return parseDsmlBlock(block, allowedToolNames)
  }
  if (kind === 'ds-calls' || kind === 'ds-call') {
    return parseDsTokenBlock(block, allowedToolNames)
  }
  return parseQwenToolCallBlock(block, allowedToolNames)
}
