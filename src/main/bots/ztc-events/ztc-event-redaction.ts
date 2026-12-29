// Recursive pre-persistence secret redaction for ZTC event payloads and results.
import { isSecretObjectKey } from '../../../shared/crash-reporting/cjk-secret-redaction'
import { redactSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'

function redactForcedValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined || typeof value === 'boolean') {
    return value
  }
  if (typeof value === 'string') {
    return value.length === 0 ? value : '[redacted]'
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? '[redacted]' : value
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return '[Circular]'
    }
    seen.add(value)
    return value.map((item) => redactForcedValue(item, seen))
  }
  if (typeof value === 'object') {
    if (seen.has(value)) {
      return '[Circular]'
    }
    seen.add(value)
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactForcedValue(v, seen)
    }
    return out
  }
  return value
}

function redactEventValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'number') {
    return value
  }
  if (typeof value === 'string') {
    return redactSecretLike(value)
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return '[Circular]'
    }
    seen.add(value)
    return value.map((item) => redactEventValue(item, seen))
  }
  if (typeof value === 'object') {
    if (seen.has(value)) {
      return '[Circular]'
    }
    seen.add(value)
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = isSecretObjectKey(k) ? redactForcedValue(v, seen) : redactEventValue(v, seen)
    }
    return out
  }
  return value
}

/** Returns a deep copy of an event payload/result object with secrets redacted and primitives preserved. */
export function redactEventRecord(
  record: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (!record) {
    return {}
  }
  const seen = new WeakSet<object>()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: redactEventValue preserves plain object shape.
  return redactEventValue(record, seen) as Record<string, unknown>
}
