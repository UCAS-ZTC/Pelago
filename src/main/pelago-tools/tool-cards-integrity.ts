// Overlap, completeness, and shared-approval consistency validators for Pelago tool cards.
import type { PelagoToolSharedCard } from '../../shared/pelago-tools'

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

export function findConflictingApprovalCopyViolations(
  cards: readonly Pick<PelagoToolSharedCard, 'name' | 'approval'>[]
): string[] {
  const firstByKind = new Map<
    string,
    { tool: string; askCopy: string; effectCopy: string }
  >()
  const violations: string[] = []
  for (const card of cards) {
    if (!card.approval) {
      continue
    }
    const { kind, askCopy, effectCopy } = card.approval
    const prev = firstByKind.get(kind)
    if (!prev) {
      firstByKind.set(kind, { tool: card.name, askCopy, effectCopy })
      continue
    }
    if (prev.askCopy !== askCopy) {
      violations.push(
        `Conflicting approval askCopy for kind "${kind}": "${prev.tool}" vs "${card.name}".`
      )
    }
    if (prev.effectCopy !== effectCopy) {
      violations.push(
        `Conflicting approval effectCopy for kind "${kind}": "${prev.tool}" vs "${card.name}".`
      )
    }
  }
  return violations
}
