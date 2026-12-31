// Overlap and completeness validators for Pelago tool cards vs remaining hand-written tables.

export function findCardTableOverlapViolations(
  tableName: string,
  cardKeys: readonly string[],
  handwrittenKeys: readonly string[]
): string[] {
  const cardSet = new Set(cardKeys)
  const violations: string[] = []
  for (const key of handwrittenKeys) {
    if (cardSet.has(key)) {
      violations.push(
        `Overlap in table "${tableName}": tool/entry "${key}" appears in both tool cards and the hand-written table.`
      )
    }
  }
  return violations
}

export function findMissingGeneratedViolations(
  tableName: string,
  expectedKeys: readonly string[],
  actualKeys: readonly string[]
): string[] {
  const actualSet = new Set(actualKeys)
  const violations: string[] = []
  for (const key of expectedKeys) {
    if (!actualSet.has(key)) {
      violations.push(
        `Missing in table "${tableName}": tool/entry "${key}" is defined in tool cards but was not generated into "${tableName}".`
      )
    }
  }
  return violations
}
