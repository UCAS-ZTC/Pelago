// The words of a short question, for finding things by what somebody wants to do.
const isLatin = (word: string): boolean => /^[\x20-\x7e]+$/.test(word)

/** Latin words as they stand; of other scripts, which put no space between words, every two characters. */
export function queryWords(query: string): string[] {
  const parts = query.toLowerCase().split(/[\s,./_\-:;"'()\u3001\u3002\uff0c\uff1a\uff1b]+/).filter(Boolean)
  const words = parts.flatMap((part) =>
    isLatin(part)
      ? part.length > 1 ? [part] : []
      : [...part].length < 3
        ? [part]
        : [...part].slice(0, -1).map((char, index) => char + [...part][index + 1])
  )
  return [...new Set(words)]
}
