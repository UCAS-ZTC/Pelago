// AST helpers for per-listener local HTTP/HTTPS/HTTP2/WS origin-guard verification.
import path from 'node:path'
import ts from 'typescript-api'
import { literalString, propertyName, unwrap } from '../module-requests/static-module-specifiers.mjs'

export const HTTP_MODULES = new Set(['http', 'node:http', 'https', 'node:https'])
export const HTTP2_MODULES = new Set(['http2', 'node:http2'])
export const WS_MODULES = new Set(['ws'])
const GUARD_MODULE_BASENAME = 'local-http-origin-guard'
export const HTTP_GUARD_EXPORTS = new Set([
  'checkLocalHttpOriginAndHost',
  'createLocalHttpOriginGuardListener'
])
export const WS_GUARD_EXPORTS = new Set(['checkLocalHttpOriginAndHost', 'createLocalWsVerifyClient'])
const ALL_GUARD_EXPORTS = new Set([...HTTP_GUARD_EXPORTS, ...WS_GUARD_EXPORTS])

export function normalized(filePath) {
  return filePath.replaceAll('\\', '/')
}

export function moduleFromCall(node) {
  const unwrapped = unwrap(node)
  if (!unwrapped || !ts.isCallExpression(unwrapped)) {
    return null
  }
  const isRequire =
    ts.isIdentifier(unwrapped.expression) && unwrapped.expression.text === 'require'
  const isBuiltin =
    ts.isPropertyAccessExpression(unwrapped.expression) &&
    ts.isIdentifier(unwrapped.expression.expression) &&
    unwrapped.expression.expression.text === 'process' &&
    unwrapped.expression.name.text === 'getBuiltinModule'
  if (!isRequire && !isBuiltin) {
    return null
  }
  return literalString(unwrapped.arguments[0])
}

function isGuardModuleSpecifier(specifier) {
  if (!specifier) {
    return false
  }
  const clean = specifier.replace(/\.[cm]?[jt]sx?$/, '')
  return clean === GUARD_MODULE_BASENAME || clean.endsWith(`/${GUARD_MODULE_BASENAME}`)
}

function resolveRelativeSourceFile(importerFile, specifier, sources) {
  if (!sources || !specifier.startsWith('.')) {
    return null
  }
  const base = path.posix.join(path.posix.dirname(normalized(importerFile)), specifier)
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.mts`,
    `${base}.js`,
    `${base}.mjs`,
    `${base}/index.ts`,
    `${base}/index.js`
  ]
  return candidates.find((candidate) => sources.has(candidate)) ?? null
}

function addNamespaceBinding(specifier, name, ctx) {
  if (HTTP_MODULES.has(specifier)) {
    ctx.httpNamespaces.add(name)
  } else if (HTTP2_MODULES.has(specifier)) {
    ctx.http2Namespaces.add(name)
  } else if (WS_MODULES.has(specifier)) {
    ctx.wsNamespaces.add(name)
  } else if (isGuardModuleSpecifier(specifier)) {
    ctx.guardNamespaces.add(name)
  }
}

function addNamedBinding(specifier, imported, local, ctx) {
  if (HTTP_MODULES.has(specifier)) {
    if (imported === 'createServer') {
      ctx.httpCreateServerBindings.add(local)
    }
    if (imported === 'Server') {
      ctx.httpServerCtorBindings.add(local)
    }
    return
  }
  if (HTTP2_MODULES.has(specifier)) {
    if (imported === 'createServer' || imported === 'createSecureServer') {
      ctx.http2CreateServerBindings.add(local)
    }
    return
  }
  if (WS_MODULES.has(specifier)) {
    if (imported === 'WebSocketServer' || imported === 'Server') {
      ctx.wsServerBindings.add(local)
    }
    return
  }
  if (isGuardModuleSpecifier(specifier)) {
    if (ALL_GUARD_EXPORTS.has(imported)) {
      ctx.guardBindings.set(local, imported)
    }
    return
  }
  if (specifier.startsWith('.')) {
    ctx.localImports.set(local, { specifier, exportedName: imported })
  }
}

export function parseModuleContext(filePath, contents) {
  const source = ts.createSourceFile(filePath, contents, ts.ScriptTarget.Latest, true)
  if (source.parseDiagnostics.length > 0) {
    throw new Error(`Cannot parse ${filePath}; local-http-server-guard ratchet must not skip it.`)
  }
  const ctx = {
    filePath,
    source,
    httpNamespaces: new Set(),
    httpCreateServerBindings: new Set(),
    httpServerCtorBindings: new Set(),
    http2Namespaces: new Set(),
    http2CreateServerBindings: new Set(),
    wsNamespaces: new Set(),
    wsServerBindings: new Set(),
    guardNamespaces: new Set(),
    guardBindings: new Map(),
    localImports: new Map(),
    localDecls: new Map(),
    classMethods: new Map()
  }

  function registerBinding(specifier, clause) {
    if (clause.name) {
      addNamespaceBinding(specifier, clause.name.text, ctx)
      if (specifier.startsWith('.') && !isGuardModuleSpecifier(specifier)) {
        ctx.localImports.set(clause.name.text, { specifier, exportedName: 'default' })
      }
    }
    const named = clause.namedBindings
    if (named && ts.isNamespaceImport(named)) {
      addNamespaceBinding(specifier, named.name.text, ctx)
    } else if (named && ts.isNamedImports(named)) {
      for (const el of named.elements) {
        if (el.isTypeOnly) {
          continue
        }
        addNamedBinding(specifier, (el.propertyName ?? el.name).text, el.name.text, ctx)
      }
    }
  }

  function registerRequire(node) {
    if (!node.initializer) {
      return
    }
    const specifier = moduleFromCall(node.initializer)
    if (!specifier) {
      return
    }
    if (ts.isIdentifier(node.name)) {
      addNamespaceBinding(specifier, node.name.text, ctx)
      return
    }
    if (ts.isObjectBindingPattern(node.name)) {
      for (const el of node.name.elements) {
        if (!ts.isIdentifier(el.name)) {
          continue
        }
        const keyNode = el.propertyName ?? el.name
        const key = ts.isIdentifier(keyNode) ? keyNode.text : literalString(keyNode)
        if (key) {
          addNamedBinding(specifier, key, el.name.text, ctx)
        }
      }
    }
  }

  function collect(node) {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.importClause &&
      !node.importClause.isTypeOnly
    ) {
      registerBinding(node.moduleSpecifier.text, node.importClause)
    } else if (ts.isVariableDeclaration(node)) {
      registerRequire(node)
      if (ts.isIdentifier(node.name) && node.initializer) {
        ctx.localDecls.set(node.name.text, node.initializer)
      }
    } else if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      ctx.localDecls.set(node.name.text, node)
    } else if (ts.isMethodDeclaration(node) && node.body && ts.isIdentifier(node.name)) {
      const list = ctx.classMethods.get(node.name.text) ?? []
      list.push(node)
      ctx.classMethods.set(node.name.text, list)
    }
    ts.forEachChild(node, collect)
  }
  collect(source)
  return ctx
}

export function isMemberOf(expr, namespaceSet, expectedNames, expectedSpecifierSet) {
  if (!ts.isPropertyAccessExpression(expr) && !ts.isElementAccessExpression(expr)) {
    return false
  }
  const member = propertyName(expr)
  if (!expectedNames.includes(member)) {
    return false
  }
  const target = unwrap(expr.expression)
  if (target && ts.isIdentifier(target) && namespaceSet.has(target.text)) {
    return true
  }
  const requiredSpec = moduleFromCall(expr.expression)
  return requiredSpec !== null && expectedSpecifierSet.has(requiredSpec)
}

function getGuardExportCalled(callee, ctx) {
  const unwrapped = unwrap(callee)
  if (!unwrapped) {
    return null
  }
  if (ts.isIdentifier(unwrapped)) {
    return ctx.guardBindings.get(unwrapped.text) ?? null
  }
  if (ts.isPropertyAccessExpression(unwrapped) || ts.isElementAccessExpression(unwrapped)) {
    const member = propertyName(unwrapped)
    const target = unwrap(unwrapped.expression)
    if (
      ALL_GUARD_EXPORTS.has(member) &&
      target &&
      ts.isIdentifier(target) &&
      ctx.guardNamespaces.has(target.text)
    ) {
      return member
    }
  }
  return null
}

export function getAssignedBindingNames(serverNode) {
  const names = new Set()
  let cursor = serverNode.parent
  while (cursor) {
    if (ts.isParenthesizedExpression(cursor) || ts.isAsExpression(cursor)) {
      cursor = cursor.parent
      continue
    }
    if (ts.isVariableDeclaration(cursor) && ts.isIdentifier(cursor.name)) {
      names.add(cursor.name.text)
      break
    }
    if (ts.isBinaryExpression(cursor) && cursor.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const lhs = unwrap(cursor.left)
      if (lhs && ts.isIdentifier(lhs)) {
        names.add(lhs.text)
      } else if (
        lhs &&
        ts.isPropertyAccessExpression(lhs) &&
        lhs.expression.kind === ts.SyntaxKind.ThisKeyword
      ) {
        names.add(`this.${lhs.name.text}`)
      }
      cursor = cursor.parent
      continue
    }
    break
  }
  return names
}

function receiverKey(expr) {
  const target = unwrap(expr)
  if (!target) {
    return null
  }
  if (ts.isIdentifier(target)) {
    return target.text
  }
  if (
    ts.isPropertyAccessExpression(target) &&
    target.expression.kind === ts.SyntaxKind.ThisKeyword
  ) {
    return `this.${target.name.text}`
  }
  return null
}

export function collectAttachedEventHandlers(ctx) {
  const eventsByReceiver = new Map()
  const ensure = (key) => {
    let bucket = eventsByReceiver.get(key)
    if (!bucket) {
      bucket = { request: [], upgrade: [], handleUpgradeScopes: [] }
      eventsByReceiver.set(key, bucket)
    }
    return bucket
  }
  function enclosingFunction(node) {
    let cursor = node.parent
    while (cursor) {
      if (ts.isFunctionLike(cursor) || ts.isSourceFile(cursor)) {
        return cursor
      }
      cursor = cursor.parent
    }
    return ctx.source
  }
  function visit(node) {
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression)
      if (callee && (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee))) {
        const method = propertyName(callee)
        const key = receiverKey(callee.expression)
        if (key && (method === 'on' || method === 'addListener' || method === 'once')) {
          const eventName = literalString(node.arguments[0])
          const listenerArg = node.arguments[1]
          if (listenerArg && (eventName === 'request' || eventName === 'upgrade')) {
            ensure(key)[eventName].push(listenerArg)
          }
        } else if (key && method === 'handleUpgrade') {
          ensure(key).handleUpgradeScopes.push(enclosingFunction(node))
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(ctx.source)
  return eventsByReceiver
}

export function createGuardVerifier(ctx, sources, parsedCache) {
  function getImportedContext(filePath) {
    let cached = parsedCache.get(filePath)
    if (!cached) {
      const text = sources.get(filePath)
      if (text === undefined) {
        return null
      }
      cached = parseModuleContext(filePath, text)
      parsedCache.set(filePath, cached)
    }
    return cached
  }

  function nodeContainsGuard(node, currentCtx, allowedExports, visited, depth) {
    if (!node || depth > 5) {
      return false
    }
    const unwrapped = unwrap(node)
    if (!unwrapped) {
      return false
    }
    if (ts.isConditionalExpression(unwrapped)) {
      return (
        nodeContainsGuard(unwrapped.whenTrue, currentCtx, allowedExports, visited, depth + 1) &&
        nodeContainsGuard(unwrapped.whenFalse, currentCtx, allowedExports, visited, depth + 1)
      )
    }
    if (
      ts.isBinaryExpression(unwrapped) &&
      (unwrapped.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
        unwrapped.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
    ) {
      return (
        nodeContainsGuard(unwrapped.left, currentCtx, allowedExports, visited, depth + 1) &&
        nodeContainsGuard(unwrapped.right, currentCtx, allowedExports, visited, depth + 1)
      )
    }
    if (ts.isIdentifier(unwrapped)) {
      return resolveSymbolGuarded(unwrapped.text, currentCtx, allowedExports, visited, depth)
    }
    let found = false
    function walk(child) {
      if (found) {
        return
      }
      if (ts.isCallExpression(child)) {
        const directGuard = getGuardExportCalled(child.expression, currentCtx)
        if (directGuard && allowedExports.has(directGuard)) {
          found = true
          return
        }
        const callee = unwrap(child.expression)
        if (callee && ts.isIdentifier(callee)) {
          if (resolveSymbolGuarded(callee.text, currentCtx, allowedExports, visited, depth + 1)) {
            found = true
            return
          }
        } else if (
          callee &&
          ts.isPropertyAccessExpression(callee) &&
          callee.expression.kind === ts.SyntaxKind.ThisKeyword
        ) {
          const visitKey = `${currentCtx.filePath}#this.${callee.name.text}`
          if (!visited.has(visitKey)) {
            visited.add(visitKey)
            for (const methodNode of currentCtx.classMethods.get(callee.name.text) ?? []) {
              if (nodeContainsGuard(methodNode.body, currentCtx, allowedExports, visited, depth + 1)) {
                found = true
                return
              }
            }
          }
        }
      }
      ts.forEachChild(child, walk)
    }
    walk(unwrapped)
    return found
  }

  function resolveSymbolGuarded(name, currentCtx, allowedExports, visited, depth) {
    if (depth > 5) {
      return false
    }
    const visitKey = `${currentCtx.filePath}#${name}`
    if (visited.has(visitKey)) {
      return false
    }
    visited.add(visitKey)
    const localNode = currentCtx.localDecls.get(name)
    if (localNode) {
      return nodeContainsGuard(localNode, currentCtx, allowedExports, visited, depth + 1)
    }
    const imported = currentCtx.localImports.get(name)
    if (imported && sources) {
      const targetFile = resolveRelativeSourceFile(currentCtx.filePath, imported.specifier, sources)
      if (!targetFile) {
        return false
      }
      const targetCtx = getImportedContext(targetFile)
      const exportedDecl = targetCtx?.localDecls.get(imported.exportedName)
      if (!targetCtx || !exportedDecl) {
        return false
      }
      return nodeContainsGuard(exportedDecl, targetCtx, allowedExports, visited, depth + 1)
    }
    return false
  }

  return {
    isHttpHandlerGuarded: (node) => nodeContainsGuard(node, ctx, HTTP_GUARD_EXPORTS, new Set(), 0),
    isWsVerifyGuarded: (node) => nodeContainsGuard(node, ctx, WS_GUARD_EXPORTS, new Set(), 0),
    isUpgradeGuarded: (node) => nodeContainsGuard(node, ctx, HTTP_GUARD_EXPORTS, new Set(), 0)
  }
}

export function findObjectPropertyValue(objExpr, keyName) {
  const unwrapped = unwrap(objExpr)
  if (!unwrapped || !ts.isObjectLiteralExpression(unwrapped)) {
    return null
  }
  for (const prop of unwrapped.properties) {
    if (ts.isPropertyAssignment(prop)) {
      const propKey = ts.isIdentifier(prop.name) ? prop.name.text : literalString(prop.name)
      if (propKey === keyName) {
        return prop.initializer
      }
    } else if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === keyName) {
      return prop.name
    } else if (ts.isMethodDeclaration(prop) && ts.isIdentifier(prop.name) && prop.name.text === keyName) {
      return prop
    }
  }
  return null
}
