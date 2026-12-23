// Spec-compliant GraphQL lexical tokenizer for Controlled Vault Proxy read-only query analysis (R2-1).

const MAX_GRAPHQL_DOCUMENT_CHARS = 128 * 1024

export type GraphqlLexToken =
  | { kind: 'name'; value: string }
  | { kind: 'punct'; value: string }
  | { kind: 'other' }

function isNameStart(code: number): boolean {
  return code === 95 || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
}

function isNameContinue(code: number): boolean {
  return isNameStart(code) || (code >= 48 && code <= 57)
}

/** Tokenizes a GraphQL document strictly while skipping comments, single-line & block strings, and commas. */
export function tokenizeGraphqlDocument(source: string): GraphqlLexToken[] | null {
  if (!source || source.length > MAX_GRAPHQL_DOCUMENT_CHARS) {
    return null
  }
  const tokens: GraphqlLexToken[] = []
  let i = source.charCodeAt(0) === 0xfeff ? 1 : 0
  const len = source.length

  while (i < len) {
    const ch = source.charCodeAt(i)
    if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d || ch === 0x2c) {
      i += 1
      continue
    }
    if (ch === 0x23) {
      i += 1
      while (i < len && source.charCodeAt(i) !== 0x0a && source.charCodeAt(i) !== 0x0d) {
        i += 1
      }
      continue
    }
    if (ch === 0x22) {
      if (source.startsWith('"""', i)) {
        i += 3
        let closed = false
        while (i < len) {
          if (source.startsWith('\\"""', i)) {
            i += 4
            continue
          }
          if (source.startsWith('"""', i)) {
            i += 3
            closed = true
            break
          }
          i += 1
        }
        if (!closed) {
          return null
        }
        tokens.push({ kind: 'other' })
        continue
      }
      i += 1
      let closed = false
      while (i < len) {
        const c = source.charCodeAt(i)
        if (c === 0x5c) {
          if (i + 1 >= len) {
            return null
          }
          const esc = source.charCodeAt(i + 1)
          // GraphQL spec §2.9.4: only valid escape chars; reject \<CR>, \<LF>, and invalid escapes.
          if (
            esc !== 0x22 &&
            esc !== 0x5c &&
            esc !== 0x2f &&
            esc !== 0x62 &&
            esc !== 0x66 &&
            esc !== 0x6e &&
            esc !== 0x72 &&
            esc !== 0x74 &&
            esc !== 0x75
          ) {
            return null
          }
          i += 2
          continue
        }
        if (c === 0x0a || c === 0x0d) {
          return null
        }
        if (c === 0x22) {
          i += 1
          closed = true
          break
        }
        i += 1
      }
      if (!closed) {
        return null
      }
      tokens.push({ kind: 'other' })
      continue
    }
    if (ch === 0x7b || ch === 0x7d || ch === 0x28 || ch === 0x29 || ch === 0x5b || ch === 0x5d) {
      tokens.push({ kind: 'punct', value: source[i]! })
      i += 1
      continue
    }
    if (ch === 0x2e && source.startsWith('...', i)) {
      tokens.push({ kind: 'other' })
      i += 3
      continue
    }
    if (
      ch === 0x21 ||
      ch === 0x24 ||
      ch === 0x26 ||
      ch === 0x3a ||
      ch === 0x3d ||
      ch === 0x40 ||
      ch === 0x7c
    ) {
      tokens.push({ kind: 'punct', value: source[i]! })
      i += 1
      continue
    }
    if (isNameStart(ch)) {
      const start = i
      i += 1
      while (i < len && isNameContinue(source.charCodeAt(i))) {
        i += 1
      }
      tokens.push({ kind: 'name', value: source.slice(start, i) })
      continue
    }
    if (ch === 0x2d || (ch >= 48 && ch <= 57)) {
      i += 1
      while (i < len && /[0-9.eE+-]/.test(source[i]!)) {
        i += 1
      }
      tokens.push({ kind: 'other' })
      continue
    }
    return null
  }
  return tokens
}
