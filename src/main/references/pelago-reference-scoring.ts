// Fuzzy + CJK-bigram relevance scoring & text clipping helpers for PelagoReferenceRegistry.

const CJK_RE = /[\u3400-\u9FFF]/

/** Fuzzy + CJK-bigram relevance scorer (0 = no match, higher = stronger match). */
export function scorePelagoReferenceMatch(
  query: string,
  ...fields: (string | null | undefined)[]
): number {
  const q = query.trim().toLowerCase()
  if (!q) {
    return 1
  }
  let best = 0
  fields.forEach((raw, index) => {
    if (!raw) {
      return
    }
    const weight = index === 0 ? 1 : index === 1 ? 0.9 : 0.6
    const f = raw.toLowerCase()
    let score = 0
    if (f === q) {
      score = 100
    } else if (f.startsWith(q)) {
      score = 80
    } else if (f.includes(q)) {
      score = 60 - Math.min(30, f.indexOf(q))
    } else {
      let qi = 0
      for (let i = 0; i < f.length && qi < q.length; i += 1) {
        if (f[i] === q[qi]) {
          qi += 1
        }
      }
      if (qi === q.length) {
        score = 20
      }
    }
    if (score === 0) {
      const terms: string[] = []
      for (const word of q.split(/\s+/)) {
        if (!word) {
          continue
        }
        if (CJK_RE.test(word)) {
          if (word.length === 1) {
            terms.push(word)
          }
          for (let i = 0; i + 1 < word.length; i += 1) {
            terms.push(word.slice(i, i + 2))
          }
        } else if (word.length >= 2) {
          terms.push(word)
        }
      }
      if (terms.length >= 2) {
        const hits = terms.filter((t) => f.includes(t)).length
        const ratio = hits / terms.length
        if (hits >= 2 || ratio >= 0.5) {
          score = 10 + 30 * ratio
        }
      }
    }
    best = Math.max(best, score * weight)
  })
  return best
}

export function rankPelagoReferenceCandidates<T extends { score?: number }>(
  items: readonly T[],
  limit: number
): T[] {
  return items
    .filter((item) => (item.score ?? 0) > 0)
    .toSorted((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, limit)
}

export function clipReferenceText(raw: string | null | undefined, max: number): string {
  const clean = (raw ?? '').replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}\u2026` : clean
}
