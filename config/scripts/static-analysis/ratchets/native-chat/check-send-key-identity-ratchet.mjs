import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import ts from 'typescript-api'
import { readTrackedSources, runCountRatchet } from '../../ratchet-baseline/ratchet-baseline.mjs'

// Static-analysis regression fence: structured chat message rows MUST key on stable
// `clientMessageId` / `SendKey` / `nativeChatSlotKey` / `message.id`, NEVER mutable array
// indexes (`index`/`i`/`idx`/`item.index`) or transient generators (`Math.random`/`Date.now`).

const BASELINE_PATH = 'config/send-key-identity-baseline.txt'
const SCAN_ROOTS = ['src/renderer/src/components/native-chat', 'mobile/src/session/native-chat']
const HEADER = [
  '# Unsafe mutable-index or transient JSX row keys in structured chat message list rendering.',
  '# This is a RATCHET: counts may only go DOWN (target: 0). Key message rows by stable',
  '# `clientMessageId` (agentJournalSubmissionKey) / `nativeChatSlotKey(slot)` / `message.id`.',
  '# Prune after a fix: pnpm check:send-key-identity-ratchet --prune'
]

const MESSAGE_ROW_COMPONENTS = new Set([
  'MessageRow',
  'NativeChatTranscriptRow',
  'NativeChatUserMessageRow',
  'NativeChatNoticeRow',
  'NativeChatQueuedMessageCard',
  'MobileNativeChatRow',
  'MobileNativeChatMessageRow'
])

const MESSAGE_COLLECTION_RE =
  /(?:message|slot|virtualItem|transcriptRow|itemNote|submission|queuedCard|queuedMessage)/i

const TRANSIENT_CALL_HOSTS = new Map([
  ['Math', new Set(['random'])],
  ['Date', new Set(['now'])],
  ['performance', new Set(['now'])],
  ['crypto', new Set(['randomUUID'])]
])
const TRANSIENT_CALLEES = new Set(['createNonSecureContextUuid', 'randomUUID'])

const REQUIRED_SEND_KEY_ANCHORS = [
  {
    file: 'src/shared/agent-session/view/structured-agent-session-echo-rows.ts',
    pattern: /agentJournalSubmissionKey\s*\(\s*entry\.clientMessageId\s*\)/,
    description: 'optimistic echoes must anchor row id on agentJournalSubmissionKey(clientMessageId)'
  },
  {
    file: 'src/renderer/src/components/native-chat/conversation/slots/native-chat-transcript-slot-selection.ts',
    pattern: /export function nativeChatSlotKey\b[\s\S]*?return slot\.message\.id\b/,
    description: 'nativeChatSlotKey must derive message row keys from stable slot.message.id'
  },
  {
    file: 'src/renderer/src/components/native-chat/viewport/virtualization/NativeChatTranscriptItems.tsx',
    pattern: /key=\{(?:item\.key|nativeChatSlotKey\(slot\))\}/,
    description: 'NativeChatTranscriptItems must key rendered rows by item.key or nativeChatSlotKey(slot)'
  },
  {
    file: 'src/renderer/src/components/native-chat/viewport/virtualization/use-native-chat-transcript-window.ts',
    pattern: /getItemKey/,
    description: 'useNativeChatTranscriptWindow must provide a stable getItemKey backed by nativeChatSlotKey'
  }
]

function isScannedPath(rel) {
  return (
    SCAN_ROOTS.some((root) => rel.startsWith(`${root}/`)) &&
    rel.endsWith('.tsx') &&
    !/\.(test|spec|fixture)\.tsx$/.test(rel) &&
    !/(?:^|[/.-])(?:test-fixture|test-support|test-harness|fixtures?)(?:[/.-]|$)|__fixtures__/.test(
      rel
    )
  )
}

function unwrapParens(node) {
  let cur = node
  while (
    cur &&
    (ts.isParenthesizedExpression(cur) ||
      ts.isAsExpression(cur) ||
      ts.isNonNullExpression(cur) ||
      ts.isSatisfiesExpression(cur))
  ) {
    cur = cur.expression
  }
  return cur
}

function containsTransientGenerator(node) {
  let found = false
  const visit = (cur) => {
    if (found) {
      return
    }
    if (ts.isCallExpression(cur)) {
      const callee = unwrapParens(cur.expression)
      if (ts.isIdentifier(callee) && TRANSIENT_CALLEES.has(callee.text)) {
        found = true
        return
      }
      if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        TRANSIENT_CALL_HOSTS.get(callee.expression.text)?.has(callee.name.text)
      ) {
        found = true
        return
      }
    }
    ts.forEachChild(cur, visit)
  }
  visit(node)
  return found
}

function isMutableIndexExpression(expr, indexParamName, itemParamName) {
  const node = unwrapParens(expr)
  if (!node) {
    return false
  }
  if (indexParamName && ts.isIdentifier(node) && node.text === indexParamName) {
    return true
  }
  if (
    itemParamName &&
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === itemParamName &&
    node.name.text === 'index'
  ) {
    return true
  }
  if (ts.isCallExpression(node)) {
    const callee = unwrapParens(node.expression)
    if (
      ts.isIdentifier(callee) &&
      callee.text === 'String' &&
      node.arguments.length === 1 &&
      isMutableIndexExpression(node.arguments[0], indexParamName, itemParamName)
    ) {
      return true
    }
  }
  if (ts.isTemplateExpression(node) && node.templateSpans.length > 0) {
    return node.templateSpans.every((span) =>
      isMutableIndexExpression(span.expression, indexParamName, itemParamName)
    )
  }
  return false
}

function tagNameOf(opening) {
  if (!opening || !opening.tagName) {
    return ''
  }
  if (ts.isIdentifier(opening.tagName)) {
    return opening.tagName.text
  }
  return opening.tagName.getText?.() ?? ''
}

function jsxContainsMessageRowComponent(node) {
  let found = false
  const visit = (cur) => {
    if (found) {
      return
    }
    if (ts.isJsxOpeningElement(cur) || ts.isJsxSelfClosingElement(cur)) {
      if (MESSAGE_ROW_COMPONENTS.has(tagNameOf(cur))) {
        found = true
        return
      }
    }
    ts.forEachChild(cur, visit)
  }
  visit(node)
  return found
}

function mapCollectionHint(callExpr) {
  if (!ts.isPropertyAccessExpression(callExpr.expression)) {
    return ''
  }
  const target = callExpr.expression.expression
  if (ts.isIdentifier(target)) {
    return target.text
  }
  if (ts.isPropertyAccessExpression(target)) {
    return target.name.text
  }
  return ''
}

function keyAttrExpression(jsxNode) {
  const attrs =
    ts.isJsxElement(jsxNode)
      ? jsxNode.openingElement.attributes.properties
      : ts.isJsxSelfClosingElement(jsxNode)
        ? jsxNode.attributes.properties
        : []
  for (const attr of attrs) {
    if (
      ts.isJsxAttribute(attr) &&
      ts.isIdentifier(attr.name) &&
      attr.name.text === 'key' &&
      attr.initializer &&
      ts.isJsxExpression(attr.initializer) &&
      attr.initializer.expression
    ) {
      return attr.initializer.expression
    }
  }
  return null
}

/** Counts unsafe mutable-index or transient JSX keys inside structured-chat message list renders. */
export function countUnsafeSendKeys(fileName, text) {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind)
  let count = 0

  const inspectMapCallback = (callExpr, fn) => {
    const firstParam = fn.parameters[0]?.name
    const secondParam = fn.parameters[1]?.name
    const itemParamName = firstParam && ts.isIdentifier(firstParam) ? firstParam.text : null
    const indexParamName = secondParam && ts.isIdentifier(secondParam) ? secondParam.text : null
    const collectionName = mapCollectionHint(callExpr)
    const isMessageMap =
      MESSAGE_COLLECTION_RE.test(collectionName) ||
      (itemParamName !== null && MESSAGE_COLLECTION_RE.test(itemParamName)) ||
      jsxContainsMessageRowComponent(fn.body)
    if (!isMessageMap) {
      return
    }
    const visitReturnJsx = (node) => {
      if (node !== fn && (ts.isArrowFunction(node) || ts.isFunctionExpression(node))) {
        return
      }
      if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
        const keyExpr = keyAttrExpression(node)
        if (
          keyExpr &&
          (containsTransientGenerator(keyExpr) ||
            isMutableIndexExpression(keyExpr, indexParamName, itemParamName))
        ) {
          count += 1
        }
        return
      }
      ts.forEachChild(node, visitReturnJsx)
    }
    visitReturnJsx(fn.body)
  }

  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'map' &&
      node.arguments.length >= 1
    ) {
      const cb = unwrapParens(node.arguments[0])
      if (cb && (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb))) {
        inspectMapCallback(node, cb)
      }
    } else if (
      ts.isJsxAttribute(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'keyExtractor' &&
      node.initializer &&
      ts.isJsxExpression(node.initializer) &&
      node.initializer.expression
    ) {
      const fn = unwrapParens(node.initializer.expression)
      if (fn && (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
        const itemParam = fn.parameters[0]?.name
        const indexParam = fn.parameters[1]?.name
        const itemName = itemParam && ts.isIdentifier(itemParam) ? itemParam.text : null
        const idxName = indexParam && ts.isIdentifier(indexParam) ? indexParam.text : null
        if (
          !ts.isBlock(fn.body) &&
          (containsTransientGenerator(fn.body) ||
            isMutableIndexExpression(fn.body, idxName, itemName))
        ) {
          count += 1
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return count
}

/** Verifies core structured-chat SendKey anchor invariants across shared & renderer files. */
export function verifySendKeyAnchors(root = process.cwd()) {
  const failures = []
  for (const anchor of REQUIRED_SEND_KEY_ANCHORS) {
    const fullPath = path.join(root, anchor.file)
    let text
    try {
      text = readFileSync(fullPath, 'utf8')
    } catch {
      failures.push(`Missing SendKey anchor file: ${anchor.file}`)
      continue
    }
    if (!anchor.pattern.test(text)) {
      failures.push(`${anchor.file}: ${anchor.description}`)
    }
  }
  return failures
}

export function collectUnsafeSendKeyCounts(root = process.cwd()) {
  const counts = new Map()
  for (const [rel, source] of readTrackedSources(root, SCAN_ROOTS, isScannedPath)) {
    const count = countUnsafeSendKeys(rel, source)
    if (count > 0) {
      counts.set(rel, count)
    }
  }
  return counts
}

export function main(root = process.cwd(), arg = undefined) {
  const anchorFailures = verifySendKeyAnchors(root)
  if (anchorFailures.length > 0) {
    for (const failure of anchorFailures) {
      console.error(`::error::SendKey anchor invariant failed: ${failure}`)
    }
    return 1
  }
  return runCountRatchet(
    {
      name: 'send-key-identity',
      baselinePath: BASELINE_PATH,
      header: HEADER,
      collect: collectUnsafeSendKeyCounts,
      unit: 'unsafe mutable-index or transient message row key(s)',
      fix: [
        'Key structured chat message rows by stable `clientMessageId` (agentJournalSubmissionKey),',
        '`nativeChatSlotKey(slot)`, or `message.id` — never array index (`index`/`item.index`) or transient IDs.'
      ]
    },
    root,
    arg
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.cwd(), process.argv[2]))
}
