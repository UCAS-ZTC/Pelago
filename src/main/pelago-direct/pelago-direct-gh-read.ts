// Policy eligibility, invocation detection, and untrusted-content fencing for read-only `gh` commands.
import { isPelagoControlledBrowserToolName } from '../../shared/ztc-bots/pelago-controlled-browser-contract'
import {
  evaluateWebDomainPolicy,
  type PelagoWebAccessPolicy
} from '../../shared/ztc-bots/pelago-web-access-policy'
import type { ReadOnlySessionMode } from '../bots/bot-look-around-policy'
import { isPelagoDirectWebToolName } from './pelago-direct-web-tool-defs'
import { commandInvokesPublicWebClient } from './pelago-direct-public-web-shell'
import { containsOutboundSecret } from './pelago-direct-web-url-guard'

export type GhReadAccessScope = {
  actsForOwner?: boolean
  readOnlyMode?: ReadOnlySessionMode | null
  webAccessPolicy?: PelagoWebAccessPolicy
  secrets?: readonly string[]
}

const GH_COMMAND_SEGMENT_RE =
  /(?:^|[;&|\r\n(]\s*)(?:(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s+)*)(?:["']?(?:[^\s"'/\\]+[\\/])?)?gh(?:\.exe)?(?=$|[\s"'`;&|<>])/i

/** True when company & employee web-access policy allows contacting GitHub (`github.com` and `api.github.com`). */
export function canReachGitHubByWebPolicy(policy: PelagoWebAccessPolicy | undefined): boolean {
  if (!policy || policy.enabled !== true) {
    return false
  }
  return (
    evaluateWebDomainPolicy('github.com', policy).allowed &&
    evaluateWebDomainPolicy('api.github.com', policy).allowed
  )
}

/** Whether read-only `gh` commands may run without owner approval in this session scope.
 *  Look-around keeps its existing contract; normal chats require owner provenance and web policy allowing GitHub. */
export function canUseReadOnlyGh(scope: GhReadAccessScope, command?: string): boolean {
  if (scope.actsForOwner !== true || scope.readOnlyMode === 'reply-only') {
    return false
  }
  if (command && containsOutboundSecret(command, scope.secrets)) {
    return false
  }
  if (scope.readOnlyMode === 'look-around') {
    return true
  }
  return canReachGitHubByWebPolicy(scope.webAccessPolicy)
}

/** True when a shell command invokes `gh` in any segment (used for untrusted output fencing, turn taint, and live web-policy refresh). */
export function commandInvokesGh(command: string): boolean {
  return command.trim() !== '' && GH_COMMAND_SEGMENT_RE.test(command)
}

/** True when a Pelago Direct tool call must refresh the live company web-access policy before gating. */
export function needsLiveWebPolicyForDirectCall(
  toolName: string,
  args: Readonly<Record<string, unknown>>
): boolean {
  return (
    isPelagoDirectWebToolName(toolName) ||
    isPelagoControlledBrowserToolName(toolName) ||
    (toolName === 'run_shell' &&
      typeof args.command === 'string' &&
      (commandInvokesGh(args.command) || commandInvokesPublicWebClient(args.command)))
  )
}

/** Untrusted external content fence label for `run_shell` invocations of `gh` on Pelago Direct. */
export function ghUntrustedSourceLabel(command: string): string | undefined {
  return commandInvokesGh(command) ? 'GitHub CLI (gh) external output' : undefined
}
