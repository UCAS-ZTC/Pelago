// Fail-closed JSON prototype-pollution and nesting-depth guard for `.pelago.json` snapshots.
export const PELAGO_SNAPSHOT_MAX_JSON_DEPTH = 24

export const POISONED_SNAPSHOT_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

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
          POISONED_SNAPSHOT_KEYS.has(k) ||
          hasForbiddenJsonKey(Object.getOwnPropertyDescriptor(node, k)?.value, depth + 1)
      )
}
