// Shared web-disabled refusal copy (with copy-pasteable approval request command) and
// unified web-policy gate for built-in browser CLI commands (`pelago tab create/goto`, `pelago bot browser`, etc.).
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { hasMatterOutsideToolGrant } from '../bots/pelago-org/pelago-matter-request-grants'
import { parseGovernedTokens } from './pelago-direct-command-tokenizer'
import type { GovernedParsedToken } from './pelago-direct-worker-command'

const CLI_WEB_REQUEST_CMD =
  'pelago bot approval request --kind use-tool --what "web" --why "<brief reason>"'
const NATIVE_WEB_REQUEST_HINT =
  'approval_request({ kind: "use-tool", what: "web", why: "<brief reason>" })'

/** Plain refusal telling the employee exactly how to request one-task web access (search, read, browser). */
export function webAccessDisabledReason(options?: {
  subject?: 'web' | 'web_search' | 'web_fetch' | 'browser'
  useCliCommand?: boolean
}): string {
  const prefix =
    options?.subject === 'web_search'
      ? 'Controlled web search is disabled for this employee by company/employee policy.'
      : options?.subject === 'web_fetch'
        ? 'Controlled webpage reading is disabled for this employee by company/employee policy.'
        : options?.subject === 'browser'
          ? 'Controlled built-in browser is disabled for this employee by company/employee policy.'
          : 'Controlled web access is disabled for this employee by company/employee policy.'
  return options?.useCliCommand
    ? `${prefix} To request one-task web access, run: ${CLI_WEB_REQUEST_CMD}`
    : `${prefix} To request one-task web access, call ${NATIVE_WEB_REQUEST_HINT} (or run: ${CLI_WEB_REQUEST_CMD}).`
}

const ALL_BROWSER_CLI_SUBCMDS = new Set([
  'tab', 'browser', 'goto', 'open-url', 'snapshot', 'screenshot', 'full-screenshot',
  'scroll', 'back', 'forward', 'reload', 'click', 'fill', 'type', 'select', 'check',
  'uncheck', 'focus', 'clear', 'select-all', 'keypress', 'hover', 'drag', 'upload', 'pdf'
])

function isOwnCli(tok: GovernedParsedToken | undefined): boolean {
  return tok !== undefined && !tok.wasQuoted && /^(?:pelago|orca|orca-dev)(?:\.cmd|\.exe)?$/i.test(tok.text)
}

function isBotWebOrBrowserCommand(tokens: readonly GovernedParsedToken[]): boolean {
  if (tokens[1]?.wasQuoted || tokens[1]?.text !== 'bot') {
    return false
  }
  const sub = tokens[2]
  if (!sub || sub.wasQuoted) {
    return false
  }
  return sub.text === 'web' || sub.text === 'browser'
}

export type PelagoBrowserCliWebGateScope = {
  actsForOwner?: boolean
  botId?: string
  sessionId?: string
  governancePolicy?: PelagoGovernancePolicy
  webAccessPolicy?: PelagoWebAccessPolicy
  onOtherEngine?: boolean
}

/**
 * Enforces the unified web-access gate on `pelago tab create/goto` and built-in browser CLI commands:
 * - When web is disabled and no `tool_web` matter grant exists: denies directly with the request command (no shell sheet).
 * - When such a grant IS active: sends the employee to the controlled browser instead of the owner's tabs.
 * - Employees with web access of their own: unchanged, the command asks like before.
 */
export function classifyPelagoBrowserCliWebGate(
  command: string,
  scope: PelagoBrowserCliWebGateScope
): { kind: 'deny'; reason: string } | null {
  const tokens = parseGovernedTokens(command)
  if (!tokens || tokens.length < 2 || !isOwnCli(tokens[0])) {
    return null
  }
  const first = tokens[1]!
  if (first.wasQuoted) {
    return null
  }
  const isBotWeb = isBotWebOrBrowserCommand(tokens)
  const isBrowserCli = ALL_BROWSER_CLI_SUBCMDS.has(first.text)
  if (!isBotWeb && !isBrowserCli) {
    return null
  }
  const hasGrant = Boolean(
    scope.actsForOwner !== false &&
      hasMatterOutsideToolGrant({
        actorBotId: scope.botId,
        sessionId: scope.sessionId,
        targetKind: 'tool_web',
        governancePolicy: scope.governancePolicy
      })
  )
  const webDisabled = scope.webAccessPolicy?.enabled === false
  if (webDisabled && !hasGrant) {
    if (scope.actsForOwner === false) {
      return {
        kind: 'deny',
        reason: 'Controlled web access is blocked on external/untrusted triggers (requires verified owner provenance).'
      }
    }
    return {
      kind: 'deny',
      reason: webAccessDisabledReason({
        subject: first.text === 'bot' && tokens[2]?.text === 'web' ? 'web' : 'browser',
        useCliCommand: scope.onOtherEngine !== false
      })
    }
  }
  // The tabs behind these commands are the owner's own, signed in or not: a yes to the web is no yes to them.
  if (!isBotWeb && hasGrant && scope.actsForOwner === true) {
    return {
      kind: 'deny',
      reason:
        'Your web access is approved, but these commands steer the owner\u2019s own tabs. Open pages with browser_open or web_fetch, or with `pelago bot browser open <url>` or `pelago bot web read --url <url>`.'
    }
  }
  return null
}
