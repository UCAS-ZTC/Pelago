// Strict GraphQL read-only query classifier for Controlled Vault Proxy (R2-1).
import { tokenizeGraphqlDocument, type GraphqlLexToken } from './pelago-direct-vault-graphql-lex'

export type GraphqlReadOnlyClassification = {
  isGraphql: boolean
  isReadOnlyQuery: boolean
  operationType?: 'query' | 'mutation' | 'subscription' | 'unknown'
  operationName?: string | null
  canonicalBody?: string
  reason?: string
}

const ALLOWED_GRAPHQL_JSON_KEYS = new Set(['query', 'operationName', 'variables'])
const FORBIDDEN_GRAPHQL_QUERY_PARAMS = new Set([
  'query',
  'operationname',
  'variables',
  'extensions',
  'documentid',
  'doc_id'
])
const GRAPHQL_PATH_RE = /(?:^|\/)(?:graphql|gql)(?:\/v\d+)?\/?$/i

function skipBalancedBlock(tokens: readonly GraphqlLexToken[], startIdx: number, open: string, close: string): number {
  if (tokens[startIdx]?.kind !== 'punct' || tokens[startIdx]?.value !== open) {
    return -1
  }
  let depth = 0
  for (let i = startIdx; i < tokens.length; i += 1) {
    const tok = tokens[i]!
    if (tok.kind === 'punct' && tok.value === open) {
      depth += 1
    } else if (tok.kind === 'punct' && tok.value === close) {
      depth -= 1
      if (depth === 0) {
        return i + 1
      }
    }
  }
  return -1
}

function skipDirectives(tokens: readonly GraphqlLexToken[], startIdx: number): number {
  let i = startIdx
  while (i < tokens.length) {
    const atTok = tokens[i]
    if (!atTok || atTok.kind !== 'punct' || atTok.value !== '@') {
      break
    }
    i += 1
    if (tokens[i]?.kind !== 'name') {
      return -1
    }
    i += 1
    const parenTok = tokens[i]
    if (parenTok?.kind === 'punct' && parenTok.value === '(') {
      i = skipBalancedBlock(tokens, i, '(', ')')
      if (i === -1) {
        return -1
      }
    }
  }
  return i
}

/** Analyzes raw GraphQL document text and optional `operationName` to prove strictly read-only query semantics. */
export function analyzeGraphqlDocumentReadOnly(
  document: string,
  operationName?: string | null
): GraphqlReadOnlyClassification {
  const tokens = tokenizeGraphqlDocument(document)
  if (!tokens || tokens.length === 0) {
    return { isGraphql: false, isReadOnlyQuery: false, reason: 'Invalid or malformed GraphQL syntax.' }
  }

  const operations: { type: 'query' | 'mutation' | 'subscription'; name: string | null }[] = []
  let i = 0
  while (i < tokens.length) {
    const tok = tokens[i]!
    if (tok.kind === 'punct' && tok.value === '{') {
      const next = skipBalancedBlock(tokens, i, '{', '}')
      if (next === -1) {
        return { isGraphql: true, isReadOnlyQuery: false, operationType: 'unknown', reason: 'Unbalanced braces.' }
      }
      operations.push({ type: 'query', name: null })
      i = next
      continue
    }
    if (tok.kind !== 'name') {
      return { isGraphql: false, isReadOnlyQuery: false, reason: 'Unexpected top-level GraphQL token.' }
    }
    if (tok.value === 'fragment') {
      i += 1
      const fragName = tokens[i]
      if (!fragName || fragName.kind !== 'name' || fragName.value === 'on') {
        return { isGraphql: true, isReadOnlyQuery: false, operationType: 'unknown', reason: 'Invalid fragment name.' }
      }
      i += 1
      const onKw = tokens[i]
      if (!onKw || onKw.kind !== 'name' || onKw.value !== 'on') {
        return { isGraphql: true, isReadOnlyQuery: false, operationType: 'unknown', reason: 'Missing fragment type condition.' }
      }
      i += 1
      if (tokens[i]?.kind !== 'name') {
        return { isGraphql: true, isReadOnlyQuery: false, operationType: 'unknown', reason: 'Missing fragment type name.' }
      }
      i = skipDirectives(tokens, i + 1)
      if (i === -1) {
        return { isGraphql: true, isReadOnlyQuery: false, operationType: 'unknown', reason: 'Malformed fragment directives.' }
      }
      const next = skipBalancedBlock(tokens, i, '{', '}')
      if (next === -1) {
        return { isGraphql: true, isReadOnlyQuery: false, operationType: 'unknown', reason: 'Malformed fragment selection set.' }
      }
      i = next
      continue
    }
    if (tok.value === 'query' || tok.value === 'mutation' || tok.value === 'subscription') {
      const opType = tok.value
      i += 1
      let opName: string | null = null
      const maybeName = tokens[i]
      if (maybeName?.kind === 'name') {
        opName = maybeName.value
        i += 1
      }
      const maybeVars = tokens[i]
      if (maybeVars?.kind === 'punct' && maybeVars.value === '(') {
        i = skipBalancedBlock(tokens, i, '(', ')')
        if (i === -1) {
          return { isGraphql: true, isReadOnlyQuery: false, operationType: opType, reason: 'Unbalanced variable definitions.' }
        }
      }
      i = skipDirectives(tokens, i)
      if (i === -1) {
        return { isGraphql: true, isReadOnlyQuery: false, operationType: opType, reason: 'Malformed operation directives.' }
      }
      const next = skipBalancedBlock(tokens, i, '{', '}')
      if (next === -1) {
        return { isGraphql: true, isReadOnlyQuery: false, operationType: opType, reason: 'Unbalanced selection set.' }
      }
      operations.push({ type: opType, name: opName })
      i = next
      continue
    }
    return { isGraphql: true, isReadOnlyQuery: false, operationType: 'unknown', reason: `Unsupported GraphQL definition "${tok.value}".` }
  }

  if (operations.length === 0) {
    return { isGraphql: true, isReadOnlyQuery: false, operationType: 'unknown', reason: 'GraphQL document has no executable operations.' }
  }
  const nonQuery = operations.find((op) => op.type !== 'query')
  if (nonQuery) {
    return {
      isGraphql: true,
      isReadOnlyQuery: false,
      operationType: nonQuery.type,
      operationName: nonQuery.name,
      reason: `GraphQL document contains non-read-only "${nonQuery.type}" operation.`
    }
  }
  const requestedName = typeof operationName === 'string' && operationName.trim() ? operationName.trim() : null
  if (!requestedName) {
    if (operations.length !== 1) {
      return { isGraphql: true, isReadOnlyQuery: false, operationType: 'query', reason: 'Multiple GraphQL operations require an explicit operationName.' }
    }
    return { isGraphql: true, isReadOnlyQuery: true, operationType: 'query', operationName: operations[0]!.name }
  }
  const matched = operations.filter((op) => op.name === requestedName)
  if (matched.length !== 1) {
    return { isGraphql: true, isReadOnlyQuery: false, operationType: 'query', operationName: requestedName, reason: `GraphQL operationName "${requestedName}" did not uniquely match a query operation.` }
  }
  return { isGraphql: true, isReadOnlyQuery: true, operationType: 'query', operationName: requestedName }
}

export function isGraphqlEndpointPath(rawUrl: string): boolean {
  try {
    return GRAPHQL_PATH_RE.test(new URL(rawUrl).pathname)
  } catch {
    return false
  }
}

export function hasGraphqlControlQueryParams(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    for (const [key] of parsed.searchParams) {
      if (FORBIDDEN_GRAPHQL_QUERY_PARAMS.has(key.trim().toLowerCase())) {
        return true
      }
    }
    return false
  } catch {
    return true
  }
}

/** Classifies a `POST` request URL + body + headers as a strictly read-only GraphQL query (with canonical JSON body). */
export function classifyReadOnlyGraphqlRequest(input: {
  rawUrl: string
  method: string
  bodyText?: string
  headers?: Readonly<Record<string, unknown>>
  hasMultipart?: boolean
}): GraphqlReadOnlyClassification {
  if (input.method.toUpperCase() !== 'POST' || input.hasMultipart) {
    return { isGraphql: false, isReadOnlyQuery: false }
  }
  if (!isGraphqlEndpointPath(input.rawUrl)) {
    return { isGraphql: false, isReadOnlyQuery: false }
  }
  if (hasGraphqlControlQueryParams(input.rawUrl)) {
    return {
      isGraphql: true,
      isReadOnlyQuery: false,
      reason: 'Read-only GraphQL POST requests cannot carry GraphQL parameters in the URL query string.'
    }
  }
  const body = input.bodyText?.trim() ?? ''
  if (!body) {
    return { isGraphql: false, isReadOnlyQuery: false }
  }
  const ctEntries = Object.entries(input.headers ?? {}).filter(([k]) => k.toLowerCase() === 'content-type')
  if (ctEntries.length > 1) {
    return { isGraphql: true, isReadOnlyQuery: false, reason: 'Duplicate Content-Type headers are not allowed.' }
  }
  const rawCt = ctEntries[0]?.[1]
  if (rawCt !== undefined && typeof rawCt !== 'string') {
    return { isGraphql: false, isReadOnlyQuery: false }
  }
  const contentType = (rawCt ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? ''
  if (contentType === 'application/graphql') {
    const res = analyzeGraphqlDocumentReadOnly(body, null)
    return res.isReadOnlyQuery ? { ...res, canonicalBody: body } : res
  }
  if (contentType && contentType !== 'application/json' && contentType !== 'application/graphql+json') {
    return { isGraphql: false, isReadOnlyQuery: false }
  }
  if (!body.startsWith('{')) {
    return { isGraphql: false, isReadOnlyQuery: false }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return { isGraphql: false, isReadOnlyQuery: false }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { isGraphql: false, isReadOnlyQuery: false }
  }
  const obj = parsed as Record<string, unknown>
  const keys = Object.keys(obj)
  if (typeof obj.query !== 'string' || keys.length === 0 || keys.some((k) => !ALLOWED_GRAPHQL_JSON_KEYS.has(k))) {
    return { isGraphql: false, isReadOnlyQuery: false }
  }
  if (obj.operationName !== undefined && obj.operationName !== null && typeof obj.operationName !== 'string') {
    return { isGraphql: true, isReadOnlyQuery: false, reason: 'Invalid operationName field.' }
  }
  const analyzed = analyzeGraphqlDocumentReadOnly(obj.query, obj.operationName ?? null)
  if (!analyzed.isReadOnlyQuery) {
    return analyzed
  }
  // Canonicalize JSON to prevent duplicate-key parser differentials between JS and upstream servers.
  const canonicalPayload: Record<string, unknown> = { query: obj.query }
  if (typeof obj.operationName === 'string' && obj.operationName.trim()) {
    canonicalPayload.operationName = obj.operationName.trim()
  }
  if (obj.variables !== undefined) {
    canonicalPayload.variables = obj.variables
  }
  return { ...analyzed, canonicalBody: JSON.stringify(canonicalPayload) }
}
