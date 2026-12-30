// Strict allowlist AST validator for `node -e` scripts that only delete statically known files.
import {
  extractNodeEvalCommand,
  type ExtractedNodeEvalCommand,
  FS_ALLOWED_FNS,
  joinAllNodePaths,
  JS_BLOCKED_NAMES,
  type JsTok,
  MAX_NODE_DELETE_PATHS,
  type NodeBinding,
  tokenizeJs
} from './pelago-direct-node-eval-extract'

export { extractNodeEvalCommand, type ExtractedNodeEvalCommand }

export type OwnDeleteNodeSourceAnalysis = {
  code: string
  opens: string[]
  deletes: string[]
}

/** Strict allowlist AST validator for `node -e` scripts performing single-file non-recursive fs.unlinkSync/rmSync. */
export function inspectOwnDeleteNodeSource(source: string): OwnDeleteNodeSourceAnalysis | null {
  const toks = tokenizeJs(source)
  if (!toks || toks.length <= 1) { return null }
  let pos = 0
  const peek = (off = 0): JsTok => toks[pos + off] ?? { kind: 'eof', value: '' }
  const next = (): JsTok => toks[pos++] ?? { kind: 'eof', value: '' }
  const match = (kind: JsTok['kind'], value?: string): boolean => {
    const t = peek()
    if (t.kind === kind && (value === undefined || t.value === value)) { pos += 1; return true }
    return false
  }
  const expectId = (): string | null => {
    const t = peek()
    if (t.kind !== 'ident' || JS_BLOCKED_NAMES.has(t.value) || t.value.includes('__')) { return null }
    pos += 1
    return t.value
  }

  const opens: string[] = []
  const deletes: string[] = []
  const addOpen = (vals: readonly string[]): boolean => {
    if (vals.length === 0 || opens.length + vals.length > 256) { return false }
    opens.push(...vals); return true
  }
  const addDelete = (vals: readonly string[]): boolean => {
    if (vals.length === 0 || deletes.length + vals.length > MAX_NODE_DELETE_PATHS) { return false }
    deletes.push(...vals); return true
  }

  const parseRequireMod = (): 'fs' | 'path' | null => {
    if (!match('ident', 'require') || !match('op', '(')) { return null }
    const arg = peek()
    if (arg.kind !== 'str') { return null }
    next()
    if (!match('op', ')')) { return null }
    if (arg.value === 'fs' || arg.value === 'node:fs') { return 'fs' }
    if (arg.value === 'path' || arg.value === 'node:path') { return 'path' }
    return null
  }

  const parseStringExpr = (env: ReadonlyMap<string, NodeBinding>): string[] | null => {
    const parseAtom = (): string[] | null => {
      const t = peek()
      if (t.kind === 'str') { next(); return [t.value] }
      if (t.kind === 'ident') {
        if (t.value === 'require') {
          const mod = parseRequireMod()
          if (mod !== 'path' || !match('op', '.') || !match('ident', 'join') || !match('op', '(')) { return null }
          return parseJoinArgs(env)
        }
        const b = env.get(t.value)
        if (!b) { return null }
        next()
        if (b.kind === 'str') { return b.values }
        if (b.kind === 'path' && match('op', '.') && match('ident', 'join') && match('op', '(')) {
          return parseJoinArgs(env)
        }
        if (b.kind === 'path_join' && match('op', '(')) { return parseJoinArgs(env) }
        return null
      }
      if (match('op', '(')) {
        const inner = parseStringExpr(env)
        return inner && match('op', ')') ? inner : null
      }
      return null
    }
    let acc = parseAtom()
    if (!acc) { return null }
    while (match('op', '+')) {
      const rhs = parseAtom()
      if (!rhs) { return null }
      const merged: string[] = []
      for (const a of acc) {
        for (const b of rhs) {
          merged.push(a + b)
          if (merged.length > MAX_NODE_DELETE_PATHS) { return null }
        }
      }
      acc = merged
    }
    return acc
  }

  const parseJoinArgs = (env: ReadonlyMap<string, NodeBinding>): string[] | null => {
    let acc: string[] | null = null
    if (peek().value === ')') { return null }
    for (;;) {
      const part = parseStringExpr(env)
      if (!part) { return null }
      acc = acc === null ? part : joinAllNodePaths(acc, part)
      if (!acc) { return null }
      if (!match('op', ',')) { break }
      if (peek().value === ')') { break }
    }
    return match('op', ')') ? acc : null
  }

  const parseRmOptions = (): boolean => {
    if (!match('op', '{')) { return false }
    const seen = new Set<string>()
    while (peek().value !== '}') {
      const keyTok = peek()
      if (keyTok.kind !== 'ident' && keyTok.kind !== 'str') { return false }
      const key = next().value
      if (seen.has(key) || (key !== 'force' && key !== 'recursive') || !match('op', ':')) { return false }
      seen.add(key)
      const val = peek()
      if (val.kind !== 'ident' || (val.value !== 'true' && val.value !== 'false')) { return false }
      next()
      if (key === 'recursive' && val.value !== 'false') { return false }
      if (!match('op', ',')) { break }
    }
    return match('op', '}')
  }

  const parseFsCall = (fnName: 'unlinkSync' | 'rmSync' | 'existsSync', env: ReadonlyMap<string, NodeBinding>): boolean => {
    if (!match('op', '(')) { return false }
    const paths = parseStringExpr(env)
    if (!paths) { return false }
    if (fnName === 'rmSync' && match('op', ',')) {
      if (peek().value !== ')' && !parseRmOptions()) { return false }
    }
    if (!match('op', ')')) { return false }
    return fnName === 'existsSync' ? addOpen(paths) : addDelete(paths)
  }

  const parseLiteralStringArray = (env: ReadonlyMap<string, NodeBinding>): string[] | null => {
    if (!match('op', '[')) { return null }
    const items: string[] = []
    while (peek().value !== ']') {
      const vals = parseStringExpr(env)
      if (!vals) { return null }
      items.push(...vals)
      if (items.length > MAX_NODE_DELETE_PATHS) { return null }
      if (!match('op', ',')) { break }
    }
    return match('op', ']') && items.length > 0 ? items : null
  }

  const parseConsoleLog = (env: ReadonlyMap<string, NodeBinding>): boolean => {
    if (!match('op', '(')) { return false }
    while (peek().value !== ')') {
      const t = peek()
      if (t.kind === 'num' || (t.kind === 'ident' && (t.value === 'true' || t.value === 'false' || t.value === 'null'))) {
        next()
      } else if (!parseStringExpr(env)) {
        return false
      }
      if (!match('op', ',')) { break }
    }
    return match('op', ')')
  }

  const parseExprStmt = (env: ReadonlyMap<string, NodeBinding>, allowBoolChain = true): boolean => {
    if (peek().value === '[') {
      const items = parseLiteralStringArray(env)
      if (!items || !match('op', '.') || !match('ident', 'forEach') || !match('op', '(')) { return false }
      const paren = match('op', '(')
      const param = expectId()
      if (!param || env.has(param) || (paren && !match('op', ')')) || !match('op', '=>')) { return false }
      const subEnv = new Map(env)
      subEnv.set(param, { kind: 'str', values: items })
      const ok = peek().value === '{' ? parseBlock(subEnv) : parseExprStmt(subEnv)
      return ok && match('op', ')')
    }
    const parseSingle = (): boolean => {
      match('op', '!')
      const t = peek()
      if (t.kind === 'ident' && t.value === 'console') {
        next()
        return match('op', '.') && match('ident', 'log') && parseConsoleLog(env)
      }
      if (t.kind === 'ident' && t.value === 'require') {
        if (parseRequireMod() !== 'fs' || !match('op', '.')) { return false }
        const m = peek()
        if (m.kind !== 'ident' || !FS_ALLOWED_FNS.has(m.value as 'unlinkSync')) { return false }
        next()
        return parseFsCall(m.value as 'unlinkSync' | 'rmSync' | 'existsSync', env)
      }
      if (t.kind === 'ident') {
        const b = env.get(t.value)
        if (!b) { return false }
        next()
        if (b.kind === 'fs') {
          if (!match('op', '.')) { return false }
          const m = peek()
          if (m.kind !== 'ident' || !FS_ALLOWED_FNS.has(m.value as 'unlinkSync')) { return false }
          next()
          return parseFsCall(m.value as 'unlinkSync' | 'rmSync' | 'existsSync', env)
        }
        if (b.kind === 'fs_fn') { return parseFsCall(b.name, env) }
      }
      return false
    }
    if (!parseSingle()) { return false }
    while (allowBoolChain && (match('op', '&&') || match('op', '||'))) {
      if (!parseSingle()) { return false }
    }
    return true
  }

  const parseConstDecl = (env: Map<string, NodeBinding>): boolean => {
    if (match('op', '{')) {
      const specs: { prop: string; alias: string }[] = []
      while (peek().value !== '}') {
        const prop = expectId()
        if (!prop) { return false }
        const alias = match('op', ':') ? expectId() : prop
        if (!alias || env.has(alias)) { return false }
        specs.push({ prop, alias })
        if (!match('op', ',')) { break }
      }
      if (!match('op', '}') || specs.length === 0 || !match('op', '=')) { return false }
      const mod = parseRequireMod()
      if (!mod) { return false }
      for (const s of specs) {
        if (mod === 'fs' && FS_ALLOWED_FNS.has(s.prop as 'unlinkSync')) {
          env.set(s.alias, { kind: 'fs_fn', name: s.prop as 'unlinkSync' | 'rmSync' | 'existsSync' })
        } else if (mod === 'path' && s.prop === 'join') {
          env.set(s.alias, { kind: 'path_join' })
        } else { return false }
      }
      return true
    }
    const name = expectId()
    if (!name || env.has(name) || !match('op', '=')) { return false }
    if (peek().kind === 'ident' && peek().value === 'require') {
      const mod = parseRequireMod()
      if (!mod) { return false }
      env.set(name, { kind: mod })
      return true
    }
    const vals = parseStringExpr(env)
    if (!vals) { return false }
    env.set(name, { kind: 'str', values: vals })
    return true
  }

  const parseBlock = (env: ReadonlyMap<string, NodeBinding>): boolean => {
    if (!match('op', '{')) { return false }
    const sub = new Map(env)
    while (peek().value !== '}' && peek().kind !== 'eof') {
      if (match('op', ';')) { continue }
      if (!parseStmt(sub)) { return false }
    }
    return match('op', '}')
  }

  const parseStmt = (env: Map<string, NodeBinding>): boolean => {
    if (match('ident', 'const')) { return parseConstDecl(env) }
    if (match('ident', 'if')) {
      if (!match('op', '(') || !parseExprStmt(env) || !match('op', ')')) { return false }
      const bodyOk = peek().value === '{' ? parseBlock(env) : parseStmt(new Map(env))
      if (!bodyOk) { return false }
      match('op', ';')
      if (match('ident', 'else')) {
        return peek().value === '{' ? parseBlock(env) : parseStmt(new Map(env))
      }
      return true
    }
    if (match('ident', 'for')) {
      if (!match('op', '(') || !match('ident', 'const')) { return false }
      const v = expectId()
      if (!v || env.has(v) || !match('ident', 'of')) { return false }
      const items = parseLiteralStringArray(env)
      if (!items || !match('op', ')')) { return false }
      const sub = new Map(env)
      sub.set(v, { kind: 'str', values: items })
      return peek().value === '{' ? parseBlock(sub) : parseStmt(sub)
    }
    if (match('ident', 'try')) {
      if (!parseBlock(env) || !match('ident', 'catch')) { return false }
      const catchEnv = new Map(env)
      if (match('op', '(')) {
        const errId = expectId()
        if (!errId || env.has(errId) || !match('op', ')')) { return false }
        catchEnv.set(errId, { kind: 'opaque' })
      }
      return parseBlock(catchEnv)
    }
    return parseExprStmt(env)
  }

  const rootEnv = new Map<string, NodeBinding>()
  while (peek().kind !== 'eof') {
    if (match('op', ';')) { continue }
    if (!parseStmt(rootEnv)) { return null }
    match('op', ';')
  }
  return deletes.length > 0 ? { code: source, opens: [...new Set(opens)], deletes: [...new Set(deletes)] } : null
}
