// The words of a query that may count as a hit in stored memory. One Chinese character alone says too little: "\u661f"
// stands in Mars, star and week alike, so in a run of two or more characters only pairs of characters count.
import { segmentCjkRun } from '../../../shared/text/cjk-tokenizer'
import { tokenizeForMemorySearch } from './memory-local-embedder'

// As in the tokenizer of the index, so that every term here can stand in an entry there.
const CJK_RUN_RE = /[\u4e00-\u9fff]+/g
/** Particles and the like: a pair across a word boundary with one of them ("\u7684\u5de5") is no word. */
const FUNCTION_WORDS: ReadonlySet<string> = new Set([
  ...'\u7684\u5730\u5f97\u4e86\u7740\u8fc7\u5728\u662f\u548c\u4e0e\u53ca\u6216\u4e5f\u90fd\u5c31\u88ab\u628a\u7ed9\u5bf9\u4ece\u5411\u4e3a\u5417\u5462\u5427\u554a\u8fd9\u90a3\u6211\u4f60\u4ed6\u5979\u5b83',
  ...'\u904e\u8207\u7d66\u5c0d\u5f9e\u70ba\u55ce\u9019'
])

function pairsOfRun(run: string): string[] {
  const pairs: string[] = []
  const found = segmentCjkRun(run)
  const words = found.join('') === run ? found : [...run]
  let at = 0
  words.forEach((word, index) => {
    for (let i = 0; i + 1 < word.length; i += 1) {
      pairs.push(run.slice(at + i, at + i + 2))
    }
    at += word.length
    const next = words[index + 1]
    // Two words side by side still make a term of their own; the dictionary does not know every compound.
    if (next !== undefined && !FUNCTION_WORDS.has(word) && !FUNCTION_WORDS.has(next)) {
      pairs.push(run.slice(at - 1, at + 1))
    }
  })
  return pairs
}

/** Distinct terms of `query`, all of them tokens of the index. */
export function memoryQueryTerms(query: string): string[] {
  const lower = query.toLowerCase()
  const terms = tokenizeForMemorySearch(lower.replace(CJK_RUN_RE, ' '))
  for (const run of lower.match(CJK_RUN_RE) ?? []) {
    terms.push(...(run.length === 1 ? [run] : pairsOfRun(run)))
  }
  return [...new Set(terms)]
}
