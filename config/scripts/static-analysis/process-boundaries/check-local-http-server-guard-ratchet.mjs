#!/usr/bin/env node
/**
 * Static-analysis security ratchet: every production HTTP/HTTPS/WebSocket server listener
 * (`http.createServer`, `https.createServer`, `new WebSocketServer`) in `src/main/` MUST either
 * enforce the shared `src/main/security/local-http-origin-guard.ts` guard OR appear in the
 * explicitly audited allowlist below with a documented defense-in-depth rationale.
 */
import { globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-api'
import { literalString, propertyName, unwrap } from '../module-requests/static-module-specifiers.mjs'
import { isTestOnlySourcePath } from './test-only-source-path.mjs'

const ROOT = path.resolve(import.meta.dirname, '../../..', '..')
const SCAN_GLOB = 'src/main/**/*.{ts,tsx,mts,cts,js,mjs,cjs}'
const HTTP_MODULES = new Set(['http', 'node:http', 'https', 'node:https'])
const WS_MODULES = new Set(['ws'])
const GUARD_MODULE_BASENAME = 'local-http-origin-guard'
const GUARD_EXPORTS = new Set([
  'checkLocalHttpOriginAndHost',
  'createLocalHttpOriginGuardListener',
  'createLocalWsVerifyClient'
])

/**
 * Explicitly audited pre-existing local HTTP/WS servers in `src/main/` that enforce their own
 * dedicated Host/Origin/token security boundaries. New listeners MUST use
 * `src/main/security/local-http-origin-guard.ts` instead of growing this allowlist.
 */
export const AUDITED_LOCAL_HTTP_SERVER_ALLOWLIST = new Map([
  [
    'src/main/bots/tool-relay/bot-tool-relay.ts',
    'Enforces loopback Host via kept.answers(), rejects all Origin headers, and requires per-bot Bearer token.'
  ],
  [
    'src/main/bots/ztc-events/ztc-local-webhook.ts',
    'Enforces assertValidWebhookHostHeader() loopback Host check + constant-time 24-byte random Bearer token.'
  ],
  [
    'src/main/browser/cdp/transport/cdp-ws-proxy.ts',
    'Enforces admitCdpProxyRequest() + verifyCdpProxyUpgrade() (strict loopback Host, rejects Origin, 32-byte path token).'
  ],
  [
    'src/main/host/electron-controlled-browser-proxy.ts',
    'Loopback-only forward HTTP/CONNECT proxy enforcing 407 Proxy-Authorization 24-byte token + dial-time SSRF pinning.'
  ],
  [
    'src/main/local-builds/local-build-feed-server.ts',
    'Ephemeral 127.0.0.1 GET-only local update feed gated by 24-byte random hex URL path token.'
  ],
  [
    'src/main/model-fabric/model-fabric-gateway-http.ts',
    'Enforces hasSingleExactHostHeader() (exact 127.0.0.1:<port>) + random Bearer gateway token + 16 MiB body cap.'
  ],
  [
    'src/main/orca-profiles/cloud-auth/loopback-callback.ts',
    'Single-use OAuth loopback callback enforcing exact 127.0.0.1:<port>/localhost:<port> Host allowlist (421 otherwise) and GET-only exact path.'
  ],
  [
    'src/main/pelago-a2a/pelago-a2a-network.ts',
    'Enforces assertValidA2aHostHeader() + isCrossSiteA2aOrigin() + IP/token rate limiting.'
  ]
])

function normalized(filePath) {
  return filePath.replaceAll('\\', '/')
}

export function isAuditedMainSourcePath(relPath) {
  const norm = normalized(relPath)
  return (
    norm.startsWith('src/main/') &&
    !norm.endsWith('.d.ts') &&
    !norm.endsWith('.d.mts') &&
    !norm.endsWith('.d.cts') &&
    !isTestOnlySourcePath(norm)
  )
}

function moduleFromCall(node) {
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

/**
 * Inspects a single source file AST for `http.createServer` / `https.createServer` / `new WebSocketServer`
 * and whether it imports and invokes `local-http-origin-guard`.
 */
export function inspectLocalHttpServerSource(filePath, contents) {
  // Fast lexical pre-filter avoids parsing thousands of unrelated files; escaped identifiers still fall through to full AST.
  if (
    !contents.includes('\\u') &&
    !/\b(?:createServer|WebSocketServer|Server)\b/.test(contents)
  ) {
    return { serverCalls: [], usesSharedGuard: false }
  }
  const source = ts.createSourceFile(filePath, contents, ts.ScriptTarget.Latest, true)
  if (source.parseDiagnostics.length > 0) {
    throw new Error(`Cannot parse ${filePath}; local-http-server-guard ratchet must not skip it.`)
  }

  const httpNamespaces = new Set()
  const httpCreateServerBindings = new Set()
  const wsNamespaces = new Set()
  const wsServerBindings = new Set()
  const guardNamespaces = new Set()
  const guardFunctionBindings = new Set()

  const serverCalls = []
  let usesSharedGuard = false

  function registerModuleBinding(specifier, clause) {
    if (HTTP_MODULES.has(specifier)) {
      if (clause.name) {
        httpNamespaces.add(clause.name.text)
      }
      const named = clause.namedBindings
      if (named && ts.isNamespaceImport(named)) {
        httpNamespaces.add(named.name.text)
      } else if (named && ts.isNamedImports(named)) {
        for (const el of named.elements) {
          if (el.isTypeOnly) {
            continue
          }
          const imported = (el.propertyName ?? el.name).text
          if (imported === 'createServer') {
            httpCreateServerBindings.add(el.name.text)
          }
        }
      }
      return
    }
    if (WS_MODULES.has(specifier)) {
      if (clause.name) {
        wsNamespaces.add(clause.name.text)
      }
      const named = clause.namedBindings
      if (named && ts.isNamespaceImport(named)) {
        wsNamespaces.add(named.name.text)
      } else if (named && ts.isNamedImports(named)) {
        for (const el of named.elements) {
          if (el.isTypeOnly) {
            continue
          }
          const imported = (el.propertyName ?? el.name).text
          if (imported === 'WebSocketServer' || imported === 'Server') {
            wsServerBindings.add(el.name.text)
          }
        }
      }
      return
    }
    if (isGuardModuleSpecifier(specifier)) {
      if (clause.name) {
        guardNamespaces.add(clause.name.text)
      }
      const named = clause.namedBindings
      if (named && ts.isNamespaceImport(named)) {
        guardNamespaces.add(named.name.text)
      } else if (named && ts.isNamedImports(named)) {
        for (const el of named.elements) {
          if (el.isTypeOnly) {
            continue
          }
          const imported = (el.propertyName ?? el.name).text
          if (GUARD_EXPORTS.has(imported)) {
            guardFunctionBindings.add(el.name.text)
          }
        }
      }
    }
  }

  function registerRequireDeclaration(node) {
    if (!node.initializer) {
      return
    }
    const specifier = moduleFromCall(node.initializer)
    if (!specifier) {
      return
    }
    if (ts.isIdentifier(node.name)) {
      if (HTTP_MODULES.has(specifier)) {
        httpNamespaces.add(node.name.text)
      } else if (WS_MODULES.has(specifier)) {
        wsNamespaces.add(node.name.text)
      } else if (isGuardModuleSpecifier(specifier)) {
        guardNamespaces.add(node.name.text)
      }
      return
    }
    if (ts.isObjectBindingPattern(node.name)) {
      for (const el of node.name.elements) {
        if (!ts.isIdentifier(el.name)) {
          continue
        }
        const keyNode = el.propertyName ?? el.name
        const key = ts.isIdentifier(keyNode) ? keyNode.text : literalString(keyNode)
        if (HTTP_MODULES.has(specifier) && key === 'createServer') {
          httpCreateServerBindings.add(el.name.text)
        } else if (WS_MODULES.has(specifier) && (key === 'WebSocketServer' || key === 'Server')) {
          wsServerBindings.add(el.name.text)
        } else if (isGuardModuleSpecifier(specifier) && GUARD_EXPORTS.has(key)) {
          guardFunctionBindings.add(el.name.text)
        }
      }
    }
  }

  function isMemberOf(expr, namespaceSet, expectedName, expectedSpecifierSet) {
    if (!ts.isPropertyAccessExpression(expr) && !ts.isElementAccessExpression(expr)) {
      return false
    }
    const member = propertyName(expr)
    if (member !== expectedName) {
      return false
    }
    const target = unwrap(expr.expression)
    if (target && ts.isIdentifier(target) && namespaceSet.has(target.text)) {
      return true
    }
    const requiredSpec = moduleFromCall(expr.expression)
    return requiredSpec !== null && expectedSpecifierSet.has(requiredSpec)
  }

  function lineOf(node) {
    return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
  }

  // Pass 1: collect imports / require bindings.
  function collectBindings(node) {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.importClause &&
      !node.importClause.isTypeOnly
    ) {
      registerModuleBinding(node.moduleSpecifier.text, node.importClause)
    } else if (ts.isVariableDeclaration(node)) {
      registerRequireDeclaration(node)
    }
    ts.forEachChild(node, collectBindings)
  }
  collectBindings(source)

  // Pass 2: locate server instantiations and guard invocations.
  function visitCalls(node) {
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression)
      if (callee) {
        if (
          (ts.isIdentifier(callee) && httpCreateServerBindings.has(callee.text)) ||
          isMemberOf(callee, httpNamespaces, 'createServer', HTTP_MODULES)
        ) {
          serverCalls.push({ kind: 'http.createServer', line: lineOf(node) })
        }
        if (
          (ts.isIdentifier(callee) && guardFunctionBindings.has(callee.text)) ||
          ((ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) &&
            GUARD_EXPORTS.has(propertyName(callee)) &&
            ts.isIdentifier(unwrap(callee.expression)) &&
            guardNamespaces.has(unwrap(callee.expression).text))
        ) {
          usesSharedGuard = true
        }
      }
    } else if (ts.isNewExpression(node)) {
      const ctor = unwrap(node.expression)
      if (
        ctor &&
        ((ts.isIdentifier(ctor) && wsServerBindings.has(ctor.text)) ||
          isMemberOf(ctor, wsNamespaces, 'WebSocketServer', WS_MODULES) ||
          isMemberOf(ctor, wsNamespaces, 'Server', WS_MODULES))
      ) {
        serverCalls.push({ kind: 'new WebSocketServer', line: lineOf(node) })
      }
    }
    ts.forEachChild(node, visitCalls)
  }
  visitCalls(source)

  return { serverCalls, usesSharedGuard }
}

export function evaluateLocalHttpServerSources(
  sources,
  allowlist = AUDITED_LOCAL_HTTP_SERVER_ALLOWLIST
) {
  const unguarded = []
  const guarded = []
  const allowlistedActive = new Set()

  for (const [rawFile, contents] of [...sources.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const file = normalized(rawFile)
    if (!isAuditedMainSourcePath(file)) {
      continue
    }
    const { serverCalls, usesSharedGuard } = inspectLocalHttpServerSource(file, contents)
    if (serverCalls.length === 0) {
      continue
    }
    if (usesSharedGuard) {
      guarded.push({ file, serverCalls })
      continue
    }
    if (allowlist.has(file)) {
      allowlistedActive.add(file)
      continue
    }
    unguarded.push({ file, serverCalls })
  }

  const staleAllowlist = [...allowlist.keys()]
    .filter((entry) => !allowlistedActive.has(entry))
    .sort()

  return { unguarded, guarded, allowlisted: [...allowlistedActive].sort(), staleAllowlist }
}

export function collectMainSources(root = ROOT) {
  const files = globSync([SCAN_GLOB], { cwd: root, exclude: ['**/node_modules/**'] })
    .map(normalized)
    .filter(isAuditedMainSourcePath)
    .sort()
  return new Map(files.map((file) => [file, readFileSync(path.join(root, file), 'utf8')]))
}

export function main(root = ROOT) {
  const { unguarded, guarded, allowlisted, staleAllowlist } = evaluateLocalHttpServerSources(
    collectMainSources(root)
  )
  for (const { file, serverCalls } of unguarded) {
    const lines = serverCalls.map((call) => `${call.kind}@L${call.line}`).join(', ')
    console.error(
      `::error file=${file}::Unguarded local HTTP/WS listener (${lines}). Every http/https.createServer or WebSocketServer in src/main/ must enforce src/main/security/local-http-origin-guard.ts (Host + Origin + Sec-Fetch-Site DNS-rebinding & cross-site guard) or have a security-audited allowlist entry.`
    )
  }
  for (const entry of staleAllowlist) {
    console.error(
      `::error file=${entry}::Stale AUDITED_LOCAL_HTTP_SERVER_ALLOWLIST entry (file no longer hosts an unguarded listener or now uses local-http-origin-guard.ts). Remove it so the allowlist only shrinks.`
    )
  }
  if (unguarded.length > 0 || staleAllowlist.length > 0) {
    return 1
  }
  console.log(
    `[local-http-server-guard-ratchet] OK — ${guarded.length} shared-guard listener file(s), ${allowlisted.length} audited legacy allowlist file(s), 0 unguarded.`
  )
  return 0
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main()
}
