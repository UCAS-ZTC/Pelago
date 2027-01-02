// Schema-aware tool-call self-healing with strict high-risk parameter security redlines (W1-02).
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import {
  HIGH_RISK_TOOL_PARAMETERS,
  isBoundedEditDistanceOne,
  isHighRiskToolParameter,
  normalizeToolIdent,
  resolveDirectToolName,
  SAFE_ARG_KEY_ALIASES
} from './pelago-direct-tool-aliases'
import { parseAndRepairDirectToolArgsJson } from './pelago-direct-tool-args-repair'

export { HIGH_RISK_TOOL_PARAMETERS, isHighRiskToolParameter, resolveDirectToolName }

type JsonSchemaNode = {
  type?: string | string[]
  properties?: Record<string, JsonSchemaNode>
  required?: string[]
  enum?: unknown[]
  anyOf?: JsonSchemaNode[]
  oneOf?: JsonSchemaNode[]
  allOf?: JsonSchemaNode[]
}

const NUMERIC_STRING_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)$/
/** The comma or bracket after the number, taken along from the JSON around it: `end_line: "253,"`. */
const LEFT_OVER_FROM_JSON = /[\s,;}\]]+$/

function collectSchemaTypes(prop: JsonSchemaNode | undefined): Set<string> {
  const out = new Set<string>()
  const visit = (node: JsonSchemaNode | undefined): void => {
    if (!node || typeof node !== 'object') {
      return
    }
    if (typeof node.type === 'string') {
      out.add(node.type)
    } else if (Array.isArray(node.type)) {
      for (const t of node.type) {
        if (typeof t === 'string') {
          out.add(t)
        }
      }
    }
    for (const group of [node.anyOf, node.oneOf, node.allOf]) {
      if (Array.isArray(group)) {
        for (const branch of group) {
          visit(branch)
        }
      }
    }
  }
  visit(prop)
  return out
}

function matchesSchemaType(value: unknown, type: string): boolean {
  switch (type) {
    case 'string':
      return typeof value === 'string'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'array':
      return Array.isArray(value)
    case 'object':
      return typeof value === 'object' && value !== null && !Array.isArray(value)
    case 'null':
      return value === null
    default:
      return false
  }
}

function fixEnumCase(value: unknown, prop: JsonSchemaNode): unknown {
  if (typeof value !== 'string' || !Array.isArray(prop.enum) || prop.enum.includes(value)) {
    return value
  }
  const lower = value.toLowerCase()
  const match = prop.enum.find((c) => typeof c === 'string' && c.toLowerCase() === lower)
  return match !== undefined ? match : value
}

function coerceSafeScalarValue(key: string, value: unknown, prop: JsonSchemaNode): unknown {
  if (isHighRiskToolParameter(key)) {
    return value
  }
  const types = collectSchemaTypes(prop)
  if (types.size === 0) {
    return value
  }
  for (const t of types) {
    if (matchesSchemaType(value, t)) {
      return fixEnumCase(value, prop)
    }
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    const digits = trimmed.replace(LEFT_OVER_FROM_JSON, '')
    if ((types.has('integer') || types.has('number')) && NUMERIC_STRING_RE.test(digits)) {
      const num = Number(digits)
      if (Number.isFinite(num) && (types.has('number') || Number.isInteger(num))) {
        return num
      }
    }
    if (types.has('boolean')) {
      const lower = trimmed.toLowerCase()
      if (lower === 'true') {
        return true
      }
      if (lower === 'false') {
        return false
      }
    }
    if (types.has('array') && trimmed.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(trimmed)
        if (Array.isArray(parsed) && !hasForbiddenJsonKey(parsed)) {
          return parsed
        }
      } catch {
        // Leave original string untouched on invalid JSON.
      }
    }
    if (types.has('object') && trimmed.startsWith('{')) {
      const parsed = parseAndRepairDirectToolArgsJson(trimmed)
      if (parsed.ok) {
        return parsed.value
      }
    }
    return fixEnumCase(value, prop)
  }
  if (types.has('string') && (typeof value === 'number' || typeof value === 'boolean')) {
    return String(value)
  }
  return value
}

/** A list written as text that swallowed the fields behind it: `options: '[...], "question": "..."'`. The fields come
 *  back to their places only when the tool knows each of them, none is given already and none carries a risk. */
function unfoldSwallowedFields(
  key: string,
  text: string,
  properties: Record<string, JsonSchemaNode>,
  given: Record<string, unknown>
): Record<string, unknown> | null {
  const body = text.trim()
  if (!body.startsWith('[')) {
    return null
  }
  for (const whole of [`{${JSON.stringify(key)}:${body}}`, `{${JSON.stringify(key)}:${body}`]) {
    try {
      const parsed = JSON.parse(whole) as Record<string, unknown>
      const others = Object.keys(parsed).filter((one) => one !== key)
      return Array.isArray(parsed[key]) &&
        !hasForbiddenJsonKey(parsed) &&
        others.every((one) => Object.hasOwn(properties, one) && !Object.hasOwn(given, one) && !isHighRiskToolParameter(one))
        ? parsed
        : null
    } catch {
      // Not written like that.
    }
  }
  return null
}

function findSafeCanonicalKey(
  rawKey: string,
  properties: Record<string, JsonSchemaNode>,
  byNorm: ReadonlyMap<string, string>
): string | null {
  const norm = normalizeToolIdent(rawKey)
  if (!norm) {
    return null
  }
  const direct = byNorm.get(norm)
  if (direct && !isHighRiskToolParameter(direct)) {
    return direct
  }
  for (const candidate of SAFE_ARG_KEY_ALIASES[norm] ?? []) {
    const canonical = byNorm.get(normalizeToolIdent(candidate))
    if (canonical && !isHighRiskToolParameter(canonical)) {
      return canonical
    }
  }
  if (norm.length >= 4) {
    const fuzzy: string[] = []
    for (const propName of Object.keys(properties)) {
      if (!isHighRiskToolParameter(propName) && isBoundedEditDistanceOne(norm, normalizeToolIdent(propName))) {
        fuzzy.push(propName)
      }
    }
    if (fuzzy.length === 1) {
      return fuzzy[0]!
    }
  }
  return null
}

/**
 * Deterministically repairs argument names (case/camel/snake/aliases/typos) and scalar types
 * against `schema`, strictly enforcing zero auto-guessing or auto-filling of high-risk parameters.
 */
export function repairDirectToolArgsAgainstSchema(
  rawArgs: Record<string, unknown>,
  schema: Record<string, unknown> | undefined
): { args: Record<string, unknown>; changed: boolean; notes: string[] } {
  const notes: string[] = []
  const node = schema as JsonSchemaNode | undefined
  const properties =
    node?.properties && typeof node.properties === 'object' ? node.properties : undefined
  if (!properties) {
    return { args: { ...rawArgs }, changed: false, notes }
  }
  const byNorm = new Map<string, string>()
  for (const propName of Object.keys(properties)) {
    byNorm.set(normalizeToolIdent(propName), propName)
  }
  const healed: Record<string, unknown> = {}
  let changed = false

  for (const [key, value] of Object.entries(rawArgs)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue
    }
    if (Object.hasOwn(properties, key)) {
      healed[key] = value
      continue
    }
    const target = findSafeCanonicalKey(key, properties, byNorm)
    if (target && !Object.hasOwn(rawArgs, target) && !Object.hasOwn(healed, target)) {
      healed[target] = value
      changed = true
      notes.push(`renamed "${key}" -> "${target}"`)
    } else {
      healed[key] = value
    }
  }

  for (const [key, value] of Object.entries(healed)) {
    const isList = typeof value === 'string' && !isHighRiskToolParameter(key) && collectSchemaTypes(properties[key]).has('array')
    const unfolded = isList && coerceSafeScalarValue(key, value, properties[key]!) === value
      ? unfoldSwallowedFields(key, value, properties, healed)
      : null
    if (unfolded) {
      Object.assign(healed, unfolded)
      changed = true
      notes.push(`took apart "${key}"`)
    }
  }

  const requiredSet = new Set(Array.isArray(node?.required) ? node.required : [])
  for (const [key, value] of Object.entries(healed)) {
    const prop = properties[key]
    if (!prop) {
      continue
    }
    if (value === null && !requiredSet.has(key) && !isHighRiskToolParameter(key)) {
      const types = collectSchemaTypes(prop)
      if (types.size > 0 && !types.has('null')) {
        delete healed[key]
        changed = true
        notes.push(`dropped null optional "${key}"`)
        continue
      }
    }
    const coerced = coerceSafeScalarValue(key, value, prop)
    if (coerced !== value) {
      healed[key] = coerced
      changed = true
      notes.push(`coerced "${key}"`)
    }
  }

  return { args: healed, changed, notes }
}

export type HealedDirectToolCall = {
  name: string
  argsJson: string
  args: Record<string, unknown> | null
  changed: boolean
  notes: string[]
  parseError?: string
}

/** End-to-end tool-call self-healing: name resolution + JSON repair + schema arg healing. */
export function healDirectToolCall(
  call: { name: string; argsJson: string },
  availableTools: readonly ModelFabricIrTool[]
): HealedDirectToolCall {
  const notes: string[] = []
  const resolvedName = resolveDirectToolName(call.name, availableTools) ?? call.name
  const renamedTool = resolvedName !== call.name
  if (renamedTool) {
    notes.push(`tool "${call.name}" -> "${resolvedName}"`)
  }
  const parsed = parseAndRepairDirectToolArgsJson(call.argsJson)
  if (!parsed.ok) {
    return {
      name: resolvedName,
      argsJson: call.argsJson,
      args: null,
      changed: renamedTool,
      notes,
      parseError: parsed.error
    }
  }
  const toolDef = availableTools.find((t) => t.name === resolvedName)
  const schemaRes = repairDirectToolArgsAgainstSchema(parsed.value, toolDef?.inputSchema)
  notes.push(...schemaRes.notes)
  const changed = renamedTool || parsed.repaired === true || schemaRes.changed
  return {
    name: resolvedName,
    argsJson: changed ? JSON.stringify(schemaRes.args) : call.argsJson,
    args: schemaRes.args,
    changed,
    notes
  }
}
