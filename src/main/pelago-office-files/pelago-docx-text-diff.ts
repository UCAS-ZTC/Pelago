// Which words of a sentence really change. The rest keeps its runs, so a date that stood there in red stays red when
// the whole sentence around it was named.

const MAX_COMPARED_CHARS = 600
/** Below this share the new text has little to do with the old one, and is written in one piece. */
const MIN_KEPT_SHARE = 0.4

export type ChangedPiece = { start: number; end: number; text: string }

/** The kept characters as pairs of places in the old and the new text (longest common subsequence). */
function keptPairs(before: string, after: string): [number, number][] {
  const width = after.length + 1
  const table = new Uint16Array((before.length + 1) * width)
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        before[i] === after[j]
          ? table[(i + 1) * width + j + 1]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!)
    }
  }
  const pairs: [number, number][] = []
  let [i, j] = [0, 0]
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      pairs.push([i, j])
      i += 1
      j += 1
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
      i += 1
    } else {
      j += 1
    }
  }
  return pairs
}

/** Pieces of `before` with what stands there instead, in order and never empty on the old side: a word that is only
 *  added takes the character in front of it along, and with it that character's look. */
export function changedPieces(before: string, after: string): ChangedPiece[] {
  if (before === after) {
    return []
  }
  const whole = [{ start: 0, end: before.length, text: after }]
  if (before.length > MAX_COMPARED_CHARS || after.length > MAX_COMPARED_CHARS) {
    return whole
  }
  const pairs = keptPairs(before, after)
  if (pairs.length < Math.max(before.length, after.length) * MIN_KEPT_SHARE) {
    return whole
  }
  const pieces: ChangedPiece[] = []
  let [oldAt, newAt] = [0, 0]
  for (const [i, j] of [...pairs, [before.length, after.length] as [number, number]]) {
    if (i > oldAt || j > newAt) {
      const isAdded = i === oldAt
      const last = pieces.at(-1)
      if (isAdded && last?.end === oldAt) {
        last.text += after.slice(newAt, j)
      } else if (isAdded && oldAt > 0) {
        pieces.push({ start: oldAt - 1, end: oldAt, text: before[oldAt - 1]! + after.slice(newAt, j) })
      } else if (isAdded) {
        pieces.push({ start: 0, end: 1, text: after.slice(newAt, j) + before[0]! })
      } else {
        pieces.push({ start: oldAt, end: i, text: after.slice(newAt, j) })
      }
    }
    oldAt = i + 1
    newAt = j + 1
  }
  return pieces
}
