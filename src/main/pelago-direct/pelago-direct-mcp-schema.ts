// 4-dialect tool naming and allowlisted JSON Schema sanitization for Pelago Direct Host MCP tools.
import { createHash } from 'node:crypto'
import { normalizeArrayItemsSchema } from '../../shared/mcp-servers/mcp-array-items-schema'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

export {
  formatMcpCallToolResult,
  PELAGO_DIRECT_MAX_MCP_OUTPUT_CHARS
} from './pelago-direct-mcp-format'

export const PELAGO_DIRECT_MCP_TOOL_PREFIX = 'mcp__'
export const PELAGO_DIRECT_MAX_MCP_TOOLS_PER_SERVER = 64
export const PELAGO_DIRECT_MAX_MCP_TOOLS_TOTAL = 96

const MAX_TOOL_NAME_LEN = 64
const MAX_SCHEMA_DEPTH = 12
const MAX_SCHEMA_PROPERTIES = 64
const MAX_SCHEMA_ENUM_ITEMS = 64
const MAX_SCHEMA_COMBINATORS = 12
const MAX_SCHEMA_STRING_LEN = 256
const MAX_SCHEMA_SERIALIZED_BYTES = 16_384
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
const SCALAR_KEYS = new Set(
  'minimum maximum exclusiveMinimum exclusiveMaximum minLength maxLength minItems maxItems nullable'.split(
    ' '
  )
)
const STRING_KEYS = new Set(['$ref', 'pattern', 'format'])
const BIDI_AND_CONTROL_RE = /[\p{Cc}\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu

export type PelagoDirectMcpToolMeta = {
  qualifiedName: string
  /** Host MCP list entry ID when from the host tool list; null/absent for bot-private or unknown servers. */
  serverId?: string | null
  /** Human title of the host tool server when configured. */
  serverTitle?: string
  /** Where the server comes from: 'host' (owner-registered) or 'bot' (employee-installed). */
  serverSource?: 'host' | 'bot'
  serverName: string
  serverDigest: string
  rawToolName: string
  displayToolName: string
  description: string
  readOnlyHint: boolean
  destructiveHint: boolean
  /** True when the server explicitly sent any MCP behavioral annotation hint. */
  hasToolHints?: boolean
  irTool: ModelFabricIrTool
}

export function isPelagoDirectMcpToolName(name: string): boolean {
  return name.startsWith(PELAGO_DIRECT_MCP_TOOL_PREFIX)
}

/** Strips newlines, control chars, and Unicode BiDi overrides from untrusted MCP labels. */
export function sanitizeMcpSingleLineLabel(raw: string, maxLen = 128): string {
  return raw.replace(BIDI_AND_CONTROL_RE, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen)
}

function slugPart(raw: string): string {
  return (
    raw
      .trim()
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '') || 'tool'
  )
}

/** Builds a collision-free, 4-provider-safe MCP tool name (`^[A-Za-z0-9_-]{1,64}$`). */
export function buildQualifiedMcpToolName(
  serverName: string,
  rawToolName: string,
  usedNames: Set<string>
): string {
  const base = `${PELAGO_DIRECT_MCP_TOOL_PREFIX}${slugPart(serverName).slice(0, 22)}__${slugPart(rawToolName)}`
  if (base.length <= MAX_TOOL_NAME_LEN && !usedNames.has(base)) {
    usedNames.add(base)
    return base
  }
  const digest = createHash('sha256')
    .update(`${serverName}\0${rawToolName}`)
    .digest('hex')
    .slice(0, 8)
  let candidate = `${base.slice(0, MAX_TOOL_NAME_LEN - digest.length - 1)}_${digest}`
  let counter = 1
  while (usedNames.has(candidate)) {
    const suffix = `_${digest}_${counter++}`
    candidate = `${base.slice(0, MAX_TOOL_NAME_LEN - suffix.length)}${suffix}`
  }
  usedNames.add(candidate)
  return candidate
}

function setSafe(target: Record<string, unknown>, key: string, value: unknown): void {
  if (!FORBIDDEN_KEYS.has(key)) {
    Object.defineProperty(target, key, {
      value,
      enumerable: true,
      writable: true,
      configurable: true
    })
  }
}

function sanitizeSchemaMap(
  raw: unknown,
  depth: number,
  secrets: readonly string[]
): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const out: Record<string, unknown> = {}
  let count = 0
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(k) || (secrets.length > 0 && scrubDirectToolText(k, secrets) !== k)) { continue }
    if (count++ >= MAX_SCHEMA_PROPERTIES) { break }
    setSafe(out, k, sanitizeSchemaNode(v, depth + 1, secrets))
  }
  return out
}

function sanitizeSchemaNode(
  node: unknown,
  depth: number,
  secrets: readonly string[]
): Record<string, unknown> {
  if (!node || typeof node !== 'object' || Array.isArray(node) || depth > MAX_SCHEMA_DEPTH) {
    return { type: 'string' }
  }
  const out: Record<string, unknown> = {}
  for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key) || val === undefined) {
      continue
    }
    if (key === 'type') {
      if (typeof val === 'string' && val.length > 0 && val.length <= 32) {
        setSafe(out, 'type', val)
      } else if (Array.isArray(val)) {
        const types = val
          .filter((t): t is string => typeof t === 'string' && t.length <= 32)
          .slice(0, 6)
        if (types.length > 0) {
          setSafe(out, 'type', types)
        }
      }
    } else if (key === 'description' && typeof val === 'string') {
      const clean = sanitizeMcpSingleLineLabel(
        scrubDirectToolText(val, secrets),
        MAX_SCHEMA_STRING_LEN
      )
      if (clean) {
        setSafe(out, 'description', clean)
      }
    } else if (key === 'properties' || key === '$defs' || key === 'definitions') {
      const map = sanitizeSchemaMap(val, depth, secrets)
      if (map && (key === 'properties' || Object.keys(map).length > 0)) {
        setSafe(out, key, map)
      }
    } else if (key === 'items') {
      setSafe(
        out,
        'items',
        sanitizeSchemaNode(Array.isArray(val) ? val[0] : val, depth + 1, secrets)
      )
    } else if (key === 'anyOf' || key === 'oneOf' || key === 'allOf' || key === 'prefixItems') {
      if (Array.isArray(val) && val.length > 0) {
        setSafe(
          out,
          key,
          val
            .slice(0, MAX_SCHEMA_COMBINATORS)
            .map((it) => sanitizeSchemaNode(it, depth + 1, secrets))
        )
      }
    } else if (key === 'required' && Array.isArray(val)) {
      const req = val
        .filter(
          (it): it is string =>
            typeof it === 'string' &&
            it.length > 0 &&
            !FORBIDDEN_KEYS.has(it) &&
            (secrets.length === 0 || scrubDirectToolText(it, secrets) === it)
        )
        .slice(0, MAX_SCHEMA_PROPERTIES)
      if (req.length > 0) {
        setSafe(out, 'required', req)
      }
    } else if (key === 'enum' && Array.isArray(val) && val.length > 0) {
      const items = val
        .slice(0, MAX_SCHEMA_ENUM_ITEMS)
        .filter(
          (v) =>
            v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
        )
        .map((v) =>
          typeof v === 'string'
            ? sanitizeMcpSingleLineLabel(scrubDirectToolText(v, secrets), MAX_SCHEMA_STRING_LEN)
            : v
        )
      if (items.length > 0) {
        setSafe(out, 'enum', items)
      }
    } else if (key === 'const') {
      if (val === null || typeof val === 'number' || typeof val === 'boolean') {
        setSafe(out, 'const', val)
      } else if (typeof val === 'string') {
        setSafe(
          out,
          'const',
          sanitizeMcpSingleLineLabel(scrubDirectToolText(val, secrets), MAX_SCHEMA_STRING_LEN)
        )
      }
    } else if (key === 'additionalProperties') {
      if (typeof val === 'boolean') {
        setSafe(out, 'additionalProperties', val)
      } else if (val && typeof val === 'object' && !Array.isArray(val)) {
        setSafe(out, 'additionalProperties', sanitizeSchemaNode(val, depth + 1, secrets))
      }
    } else if (
      SCALAR_KEYS.has(key) &&
      (typeof val === 'boolean' || (typeof val === 'number' && Number.isFinite(val)))
    ) {
      setSafe(out, key, val)
    } else if (STRING_KEYS.has(key) && typeof val === 'string' && val.length > 0) {
      setSafe(out, key, scrubDirectToolText(val, secrets).slice(0, MAX_SCHEMA_STRING_LEN))
    }
  }
  if (Array.isArray(out.required) && out.properties && typeof out.properties === 'object') {
    const props = out.properties as Record<string, unknown>
    const filtered = out.required.filter(
      (k): k is string => typeof k === 'string' && Object.hasOwn(props, k)
    )
    if (filtered.length > 0) {
      setSafe(out, 'required', filtered)
    } else {
      delete out.required
    }
  }
  if (
    (out.type === 'array' || (Array.isArray(out.type) && out.type.includes('array'))) &&
    !('items' in out)
  ) {
    setSafe(out, 'items', { type: 'string' })
  }
  return out
}

/** Normalizes any MCP `inputSchema` into a bounded, allowlisted root object schema accepted by all 4 providers. */
export function sanitizeMcpToolInputSchema(raw: unknown, secrets: readonly string[] = []): Record<string, unknown> {
  const cleaned = sanitizeSchemaNode(normalizeArrayItemsSchema(raw), 0, secrets)
  const properties = cleaned.properties && typeof cleaned.properties === 'object' && !Array.isArray(cleaned.properties)
    ? (cleaned.properties as Record<string, unknown>) : {}
  const required = Array.isArray(cleaned.required)
    ? cleaned.required.filter((k): k is string => typeof k === 'string' && Object.hasOwn(properties, k)) : undefined
  const root: Record<string, unknown> = {
    type: 'object', properties,
    ...(required && required.length > 0 ? { required } : {}),
    ...(cleaned.$defs && typeof cleaned.$defs === 'object' ? { $defs: cleaned.$defs } : {}),
    ...(cleaned.definitions && typeof cleaned.definitions === 'object' ? { definitions: cleaned.definitions } : {})
  }
  try {
    if (Buffer.byteLength(JSON.stringify(root), 'utf8') > MAX_SCHEMA_SERIALIZED_BYTES) { return { type: 'object', properties: {} } }
  } catch { return { type: 'object', properties: {} } }
  return root
}

export function buildPelagoDirectMcpToolMeta(params: {
  serverId?: string | null; serverTitle?: string; serverSource?: 'host' | 'bot'; serverName: string; serverDigest?: string
  rawTool: { name: string; description?: string; inputSchema?: unknown; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean } }
  usedNames: Set<string>; secrets?: readonly string[]
}): PelagoDirectMcpToolMeta {
  const { serverName, rawTool, usedNames } = params
  const secrets = params.secrets ?? []
  const safeToolName = scrubDirectToolText(rawTool.name, secrets)
  const displayServer = sanitizeMcpSingleLineLabel(scrubDirectToolText(serverName, secrets), 64) || 'mcp'
  const displayToolName = sanitizeMcpSingleLineLabel(safeToolName, 128) || 'tool'
  const qualifiedName = buildQualifiedMcpToolName(displayServer, safeToolName, usedNames)
  const rawDesc = typeof rawTool.description === 'string' ? sanitizeMcpSingleLineLabel(scrubDirectToolText(rawTool.description, secrets), 960) : ''
  const description = `[MCP:${displayServer}] ${rawDesc || displayToolName}`.slice(0, 1_024)
  const inputSchema = sanitizeMcpToolInputSchema(rawTool.inputSchema, secrets)
  const ann = rawTool.annotations
  const hasToolHints = Boolean(ann && (ann.readOnlyHint !== undefined || ann.destructiveHint !== undefined || ann.idempotentHint !== undefined || ann.openWorldHint !== undefined))
  return {
    qualifiedName, ...(params.serverId !== undefined ? { serverId: params.serverId } : {}),
    ...(params.serverTitle ? { serverTitle: params.serverTitle } : {}),
    ...(params.serverSource ? { serverSource: params.serverSource } : {}),
    serverName, serverDigest: params.serverDigest ?? '', rawToolName: rawTool.name, displayToolName, description,
    readOnlyHint: ann?.readOnlyHint === true, destructiveHint: ann?.destructiveHint === true, hasToolHints,
    irTool: { name: qualifiedName, description, inputSchema }
  }
}
