// Search results of one file that say the same: a line, and the whole paragraph it stands in.
export type SharedMemoryMatch = { file: string; line: string }

/** A longer paragraph is not returned in place of its lines: whoever searched wants the words that matched. */
export const MAX_FULLER_MATCH_CHARS = 500

const comparable = (line: string): string =>
  line
    .split(/\r?\n/)
    .map((part) => part.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, '').replace(/\s+/g, ' '))
    .filter(Boolean)
    .join('\n')

/**
 * Of two results of a file where one holds the other, the fuller one stays, unless it is too long to read at a glance;
 * then the shorter one does. The one that stays takes the place of whichever came first.
 */
export function withoutRepeatedMatches(matches: readonly SharedMemoryMatch[]): SharedMemoryMatch[] {
  const kept: (SharedMemoryMatch & { text: string })[] = []
  for (const match of matches) {
    const text = comparable(match.line)
    const isSame = (other: { file: string; text: string }): boolean =>
      other.file === match.file && (other.text.includes(text) || text.includes(other.text))
    const same = kept.filter(isSame)
    if (same.length === 0) {
      kept.push({ ...match, text })
      continue
    }
    const isFuller = same.every((other) => text.length > other.text.length)
    const keepsNew = isFuller
      ? text.length <= MAX_FULLER_MATCH_CHARS
      : same.some((other) => other.text.length > MAX_FULLER_MATCH_CHARS && other.text.length > text.length)
    if (!keepsNew) {
      continue
    }
    const at = kept.indexOf(same[0]!)
    kept[at] = { ...match, text }
    for (const other of same.slice(1)) {
      kept.splice(kept.indexOf(other), 1)
    }
  }
  return kept.map(({ file, line }) => ({ file, line }))
}
