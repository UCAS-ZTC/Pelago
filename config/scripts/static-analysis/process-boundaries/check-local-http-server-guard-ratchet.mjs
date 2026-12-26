#!/usr/bin/env node
/**
 * Static-analysis security ratchet: EVERY individual production HTTP/HTTPS/HTTP2/WebSocket server
 * listener (`http.createServer`, `https.createServer`, `new http.Server`, `new https.Server`,
 * `http2.createServer`, `http2.createSecureServer`, `new WebSocketServer`) in `src/main/` MUST
 * enforce `src/main/security/local-http-origin-guard.ts` PER LISTENER OR appear in the explicitly
 * audited legacy allowlist below.
 */
import { globSync, readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-api'
import { unwrap } from '../module-requests/static-module-specifiers.mjs'
import {
  collectAttachedEventHandlers,
  createGuardVerifier,
  findObjectPropertyValue,
  getAssignedBindingNames,
  HTTP2_MODULES,
  HTTP_MODULES,
  isMemberOf,
  normalized,
  parseModuleContext,
  WS_MODULES
} from './local-http-server-guard-ast.mjs'
import { isTestOnlySourcePath } from './test-only-source-path.mjs'

const ROOT = path.resolve(import.meta.dirname, '../../..', '..')
const SCAN_GLOB = 'src/main/**/*.{ts,tsx,mts,cts,js,mjs,cjs}'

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

/**
 * Inspects a single source file AST for EVERY individual HTTP/HTTPS/HTTP2/WS listener and verifies
 * per-listener `local-http-origin-guard` coverage (including `new http.Server()` and `http2.createServer()`).
 */
export function inspectLocalHttpServerSource(
  filePath,
  contents,
  sources = null,
  parsedCache = new Map()
) {
  if (
    !contents.includes('\\u') &&
    (!/(?:http|ws)/i.test(contents) ||
      !/\b(?:createServer|createSecureServer|WebSocketServer|Server)\b/.test(contents))
  ) {
    return { serverCalls: [], unguardedCalls: [], usesSharedGuard: false }
  }

  const ctx = parseModuleContext(filePath, contents)
  const verifier = createGuardVerifier(ctx, sources, parsedCache)
  const attachedEvents = collectAttachedEventHandlers(ctx)
  const serverCalls = []

  function lineOf(node) {
    return ctx.source.getLineAndCharacterOfPosition(node.getStart(ctx.source)).line + 1
  }

  function pickHttpListenerArgs(args) {
    if (!args || args.length === 0) {
      return []
    }
    const last = unwrap(args.at(-1))
    if (args.length === 1 && last && ts.isObjectLiteralExpression(last)) {
      return []
    }
    return last ? [last] : []
  }

  function isHttpListenerGuarded(node, args) {
    const bindingNames = getAssignedBindingNames(node)
    const directArgs = pickHttpListenerArgs(args)
    const attachedRequests = []
    const attachedUpgrades = []
    for (const name of bindingNames) {
      const bucket = attachedEvents.get(name)
      if (bucket) {
        attachedRequests.push(...bucket.request)
        attachedUpgrades.push(...bucket.upgrade)
      }
    }
    const requestHandlers = [...directArgs, ...attachedRequests]
    if (requestHandlers.length === 0) {
      return false
    }
    if (!requestHandlers.every((handler) => verifier.isHttpHandlerGuarded(handler))) {
      return false
    }
    if (attachedUpgrades.length > 0) {
      return attachedUpgrades.every((handler) => verifier.isUpgradeGuarded(handler))
    }
    return true
  }

  function isWsListenerGuarded(node) {
    const optsArg = node.arguments?.[0]
    const verifyClientExpr = optsArg ? findObjectPropertyValue(optsArg, 'verifyClient') : null
    if (verifyClientExpr && verifier.isWsVerifyGuarded(verifyClientExpr)) {
      return true
    }
    const noServerExpr = optsArg ? findObjectPropertyValue(optsArg, 'noServer') : null
    const isNoServer = noServerExpr !== null && noServerExpr.kind === ts.SyntaxKind.TrueKeyword
    if (isNoServer) {
      const scopes = []
      for (const name of getAssignedBindingNames(node)) {
        const bucket = attachedEvents.get(name)
        if (bucket) {
          scopes.push(...bucket.handleUpgradeScopes)
        }
      }
      if (scopes.length > 0 && scopes.every((scope) => verifier.isUpgradeGuarded(scope))) {
        return true
      }
    }
    return false
  }

  function visit(node) {
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression)
      if (callee) {
        if (
          (ts.isIdentifier(callee) && ctx.httpCreateServerBindings.has(callee.text)) ||
          isMemberOf(callee, ctx.httpNamespaces, ['createServer'], HTTP_MODULES)
        ) {
          serverCalls.push({
            kind: 'http.createServer',
            line: lineOf(node),
            guarded: isHttpListenerGuarded(node, node.arguments)
          })
        } else if (
          (ts.isIdentifier(callee) && ctx.http2CreateServerBindings.has(callee.text)) ||
          isMemberOf(callee, ctx.http2Namespaces, ['createServer', 'createSecureServer'], HTTP2_MODULES)
        ) {
          serverCalls.push({
            kind: 'http2.createServer',
            line: lineOf(node),
            guarded: isHttpListenerGuarded(node, node.arguments)
          })
        }
      }
    } else if (ts.isNewExpression(node)) {
      const ctor = unwrap(node.expression)
      if (ctor) {
        if (
          (ts.isIdentifier(ctor) && ctx.httpServerCtorBindings.has(ctor.text)) ||
          isMemberOf(ctor, ctx.httpNamespaces, ['Server'], HTTP_MODULES)
        ) {
          serverCalls.push({
            kind: 'new http.Server',
            line: lineOf(node),
            guarded: isHttpListenerGuarded(node, node.arguments)
          })
        } else if (
          (ts.isIdentifier(ctor) && ctx.wsServerBindings.has(ctor.text)) ||
          isMemberOf(ctor, ctx.wsNamespaces, ['WebSocketServer', 'Server'], WS_MODULES)
        ) {
          serverCalls.push({
            kind: 'new WebSocketServer',
            line: lineOf(node),
            guarded: isWsListenerGuarded(node)
          })
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(ctx.source)

  const unguardedCalls = serverCalls.filter((call) => !call.guarded)
  const usesSharedGuard = serverCalls.length > 0 && unguardedCalls.length === 0
  return { serverCalls, unguardedCalls, usesSharedGuard }
}

export function evaluateLocalHttpServerSources(
  sources,
  allowlist = AUDITED_LOCAL_HTTP_SERVER_ALLOWLIST
) {
  const unguarded = []
  const guarded = []
  const allowlistedActive = new Set()
  const parsedCache = new Map()
  const normalizedSources = new Map(
    [...sources.entries()].map(([rawFile, text]) => [normalized(rawFile), text])
  )

  for (const [file, contents] of [...normalizedSources.entries()].sort(([a], [b]) =>
    a < b ? -1 : 1
  )) {
    if (!isAuditedMainSourcePath(file)) {
      continue
    }
    const { serverCalls, unguardedCalls, usesSharedGuard } = inspectLocalHttpServerSource(
      file,
      contents,
      normalizedSources,
      parsedCache
    )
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
    unguarded.push({ file, serverCalls: unguardedCalls })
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
      `::error file=${file}::Unguarded local HTTP/WS listener (${lines}). Every http/https/http2 server or WebSocketServer in src/main/ must enforce src/main/security/local-http-origin-guard.ts per listener (Host + Origin + Sec-Fetch-Site DNS-rebinding & cross-site guard) or have a security-audited allowlist entry.`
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
