// Finds the matters of a chat that a few words are about. Words count by how rare they are in this record, so that
// "the table" says little where every matter has one. Chinese has no spaces: two characters together are a word.

const WORD_RE = /[a-z0-9][a-z0-9_.-]*[a-z0-9]|[a-z0-9]|[\u3400-\u9fff]+/g

export function searchTerms(text: string): string[] {
  const terms = new Set<string>()
  for (const [word] of text.toLowerCase().matchAll(WORD_RE)) {
    if (word.charCodeAt(0) < 0x3400) {
      terms.add(word)
    } else if (word.length === 1) {
      terms.add(word)
    } else {
      for (let index = 0; index < word.length - 1; index += 1) {
        terms.add(word.slice(index, index + 2))
      }
    }
  }
  return [...terms]
}

export type SearchHit<T> = {
  entry: T
  /** Share of the query's weight found here, 0 to 1, among the words this record knows at all. */
  share: number
  terms: string[]
}

export function searchEntries<T>(
  query: string,
  entries: readonly T[],
  textOf: (entry: T) => string
): SearchHit<T>[] {
  const texts = entries.map((entry) => textOf(entry).toLowerCase())
  const weights = new Map<string, number>()
  for (const term of searchTerms(query)) {
    const found = texts.filter((text) => text.includes(term)).length
    if (found > 0) {
      weights.set(term, Math.log(1 + entries.length / found))
    }
  }
  const total = [...weights.values()].reduce((sum, weight) => sum + weight, 0)
  const phrase = query.trim().toLowerCase()
  return entries
    .map((entry, index) => {
      const text = texts[index]!
      const terms = [...weights.keys()].filter((term) => text.includes(term))
      const found = terms.reduce((sum, term) => sum + weights.get(term)!, 0)
      return { entry, terms, share: total === 0 ? 0 : text.includes(phrase) ? 1 : found / total }
    })
    .filter(({ share }) => share > 0)
    .toSorted((a, b) => b.share - a.share)
}
