// Semantic outside-tool matcher, disambiguator, and safe blocked-tool candidate formatter for `approval_request`.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoMatterRequestTargetKind } from '../../../shared/ztc-bots/pelago-matter-request-contract'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'

export type UseToolCandidate = {
  targetKind: Extract<
    PelagoMatterRequestTargetKind,
    'tool_web' | 'tool_vault' | 'tool_server' | 'tool_mcp' | 'tool_a2a'
  >
  canonicalTarget: string
  /** Name the employee can pass to `--what` (never includes secret values or server hosts). */
  requestName: string
  displayTarget: string
  blocked: boolean
  alreadyAllowedMessage: string
  /** Safe to enumerate when `what` is unrecognized (false for unauthorized vault secrets & server addresses). */
  listableWhenUnknown: boolean
  ownerOnlyApproval?: boolean
  matchNames: readonly string[]
}

// ASCII-safe regex matching web/browser/tab intents in English, Simplified Chinese, and Traditional Chinese.
const WEB_INTENT_RE =
  /(?:^|[^a-z0-9_])(?:web(?:[\s_-]+(?:read|search|fetch|access|browse|browsing|page|pages|tool|tools))?|web_search|web_fetch|web_read|browser(?:[\s_-]+(?:open|snapshot|click|type|scroll|screenshot|use))?|browser_open|browser_snapshot|browser_screenshot|browser_scroll|tab[\s_-]+(?:create|goto|list|show|current|switch|close)|open-url)(?=$|[^a-z0-9_])|\b(?:pelago|orca)\s+(?:bot\s+(?:web|browser)|tab\s+(?:create|goto)|goto|open-url)\b|\u8054\u7f51|\u806f\u7db2|\u4e0a\u7f51|\u4e0a\u7db2|\u7f51\u9875|\u7db2\u9801|\u7f51\u5740|\u7db2\u5740|\u6d4f\u89c8\u5668|\u700f\u89bd\u5668|\u6d4f\u89c8\u7f51\u9875|\u8bbf\u95ee\u7f51\u7ad9|\u6253\u5f00\u7f51\u9875|\u6253\u958b\u7db2\u9801|\u6253\u5f00\u94fe\u63a5|\u641c\u7d22\u7f51\u9875|\u67e5\u7f51\u9875|\u8bfb\u7f51\u9875|\u8b80\u7db2\u9801|\u5916\u7f51|\u4e92\u8054\u7f51|\u7db2\u8def|\u7f51\u7edc\u8bbf\u95ee/i

function escapeRe(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function matchesNameInWhat(what: string, strippedLower: string, name: string): 'exact' | 'mention' | null {
  const clean = name.trim()
  if (!clean) {
    return null
  }
  const low = clean.toLowerCase()
  if (strippedLower === low) {
    return 'exact'
  }
  if (clean.length < 2) {
    return null
  }
  const isAsciiWord = /^[a-z0-9._ -]+$/i.test(clean)
  if (!isAsciiWord) {
    return what.toLowerCase().includes(low) ? 'mention' : null
  }
  const boundaryRe = new RegExp(`(?:^|[^a-z0-9_-])${escapeRe(low)}(?=$|[^a-z0-9_-])`, 'i')
  return boundaryRe.test(what) ? 'mention' : null
}

/** Matches `what` by intent and registered names; returns exact or mentioned distinct candidates. */
export function matchUseToolCandidates(
  rawWhat: string,
  candidates: readonly UseToolCandidate[]
): { exact: UseToolCandidate[]; mentioned: UseToolCandidate[] } {
  const what = rawWhat.trim()
  const strippedLower = what.toLowerCase().replace(/^(?:vault|server|mcp|a2a):/, '').trim()
  const exact: UseToolCandidate[] = []
  const mentioned: UseToolCandidate[] = []
  for (const cand of candidates) {
    if (cand.targetKind === 'tool_web') {
      if (strippedLower === 'web' || strippedLower === 'browser') {
        exact.push(cand)
        mentioned.push(cand)
      } else if (WEB_INTENT_RE.test(what)) {
        mentioned.push(cand)
      }
      continue
    }
    let best: 'exact' | 'mention' | null = null
    for (const name of cand.matchNames) {
      const m = matchesNameInWhat(what, strippedLower, name)
      if (m === 'exact') {
        best = 'exact'
        break
      }
      if (m === 'mention') {
        best = 'mention'
      }
    }
    if (best === 'exact') {
      exact.push(cand)
      mentioned.push(cand)
    } else if (best === 'mention') {
      mentioned.push(cand)
    }
  }
  return { exact, mentioned }
}

/** Formats a copy-pasteable request command tailored to the employee's engine. */
export function formatMatterRequestCommand(
  botAgent: Bot['agent'],
  kind: 'use-tool' | 'skip-step',
  requestName: string,
  sessionId?: string
): string {
  const safeName = requestName.replace(/["\r\n]/g, ' ').trim()
  if (callsPelagoTools(botAgent, sessionId)) {
    return `approval_request({ kind: "${kind}", what: "${safeName}", why: "<brief reason>" })`
  }
  return `pelago bot approval request --kind ${kind} --what "${safeName}" --why "<brief reason>"`
}

export function formatUseToolRequestCommand(
  botAgent: Bot['agent'],
  requestName: string,
  sessionId?: string
): string {
  return formatMatterRequestCommand(botAgent, 'use-tool', requestName, sessionId)
}

/** Formats a disambiguation refusal listing all matched tools without guessing. */
export function formatAmbiguousToolRefusal(
  what: string,
  botAgent: Bot['agent'],
  matches: readonly UseToolCandidate[],
  sessionId?: string
): string {
  const lines = matches
    .filter((m) => m.listableWhenUnknown || m.blocked)
    .map((m) => {
      const label = m.listableWhenUnknown ? m.requestName : m.displayTarget
      const status = m.blocked ? 'blocked' : 'already allowed'
      return `- ${label} (${status}): ${formatUseToolRequestCommand(botAgent, m.requestName, sessionId)}`
    })
  return [
    `Your request "${what}" matches multiple tools, so no approval sheet was created. Pick one and re-run:`,
    ...lines
  ].join('\n')
}

/** Formats a helpful fallback listing ONLY safely-listable tools actually blocked for this employee. */
export function formatUnrecognizedToolRefusal(
  what: string,
  botAgent: Bot['agent'],
  candidates: readonly UseToolCandidate[],
  sessionId?: string
): string {
  const blockedListable = candidates.filter((c) => c.blocked && c.listableWhenUnknown)
  if (blockedListable.length === 0) {
    return `No blocked tool matching "${what}" was found, and no general tool is currently blocked for you. If a specific saved service or server was blocked by name, pass its exact name.`
  }
  const lines = blockedListable.map(
    (c) => `- ${c.requestName} (${c.displayTarget}): ${formatUseToolRequestCommand(botAgent, c.requestName, sessionId)}`
  )
  return [
    `Could not match "${what}" to a blocked tool. Tools currently blocked for you that you can request:`,
    ...lines
  ].join('\n')
}
