// Viewing through Pelago's own commands (`pelago bot chats`, `pelago automations list`, ...) needs nobody's
// approval, in any chat. What counts as viewing is the list a look-around run is held to.
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import {
  codexCommandShells,
  lookAroundShellDecision,
  runsOnlyOwnCli,
  runsOnlyOwnCliOrGh
} from '../bots/bot-look-around-policy'
import { unwrapShell } from '../bots/bot-look-around-shell-syntax'
import { matchCatalogViewCommand, stripShortWaitPrefix } from './pelago-cli-command-check'
import { canUseReadOnlyGh } from './pelago-direct-gh-read'
import { isSafeGhApiReadCommand } from './pelago-direct-gh-api-read'
import {
  isReadOnlyGhSearchOrChain,
  matchOwnCliJsonRedirectToNewFile,
  type OwnCliExtraScope,
  type OwnCliJsonRedirectMatch
} from './pelago-direct-own-cli-extras'

export { isOwnAgentRead } from './pelago-direct-own-agent-read'
export type { OwnCliJsonRedirectMatch }

type OwnCliReadScope = OwnCliExtraScope & {
  webAccessPolicy?: PelagoWebAccessPolicy
}

/** The first lines of a help text: `pelago bot item -h 2>&1 | head -40`. */
const HELP_CUT_RE =
  /^([^|;&<>\r\n]*\s(?:--help|-help|-h|help)(?:\s+--json)?)(?:\s+2>(?:&1|\/dev\/null|\$null))?\s*\|\s*(?:(?:head|tail)(?:\s+-(?:n\s*)?\d+)?|select-object\s+-(?:first|last)\s+\d+|more)\s*$/i

/** Files opened by a read-only Pelago CLI or authorized `gh` view command, or null when not a pure view. */
export function ownCliReadFiles(raw: string, scope: OwnCliReadScope): string[] | null {
  if (scope.actsForOwner !== true) {
    return null
  }
  const unwrapped = unwrapShell(raw).replace(HELP_CUT_RE, '$1')
  const command = stripShortWaitPrefix(unwrapped)
  if (isSafeGhApiReadCommand(command, scope) || isReadOnlyGhSearchOrChain(command, scope)) {
    return []
  }
  const runsOnlyAllowedPrograms = canUseReadOnlyGh(scope, command)
    ? runsOnlyOwnCliOrGh
    : runsOnlyOwnCli
  // `bot doc read` carries a local `--file` path that must stay under catalog path checks outside look-around.
  const needsCatalogPathCheck =
    scope.readOnlyMode !== 'look-around' && /\bbot\s+doc\s+read\b/i.test(command.replace(/["']/g, ''))
  if (
    !needsCatalogPathCheck &&
    runsOnlyAllowedPrograms(command) &&
    lookAroundShellDecision(command, codexCommandShells(scope.platform)).decision === 'allow'
  ) {
    return []
  }
  if (scope.readOnlyMode === 'look-around') {
    return null
  }
  return matchCatalogViewCommand(unwrapped, scope)?.opens ?? null
}

/** Whether every part of the command only views, in every shell it may run in. `gh` contacts GitHub
 *  as the owner, so it counts only in a look, which nobody watches and which may read nothing else. */
export function isOwnCliRead(raw: string, scope: OwnCliReadScope): boolean {
  return ownCliReadFiles(raw, scope) !== null
}

/** Programs that only cut, sort or lay out what a command printed. */
const OUTPUT_FILTERS: ReadonlySet<string> = new Set(
  (
    'head tail grep sort uniq wc cat less more jq findstr ' +
    'select-object select-string sort-object measure-object out-string out-file ' +
    'format-table format-list convertfrom-json'
  ).split(' ')
)

/** Code written in the command itself, never a script file, which may do anything else as well. */
const SCRIPT_AFTER_PIPE_RE =
  /^\|\s*(?:(?:python3?|py|node|perl|ruby)(?:\.exe)?\s+-(?:c|e|p|pe|ne)\b|(?:awk|sed|tr|cut)(?:\.exe)?\s)/i

/** The command before its output is piped into plain filters or redirected; null when anything else
 *  follows, since that is more than a view. */
function withoutOutputHandling(command: string): string | null {
  const start = command.search(/\d?>|\|/)
  if (start === -1) {
    return command
  }
  // A small script over the output, whatever it does: the model can read the output itself.
  if (SCRIPT_AFTER_PIPE_RE.test(command.slice(start))) {
    return command.slice(0, start)
  }
  const rest = command.slice(start).replace(/\d?>>?[ \t]*[^ \t|]*/g, '')
  const [before, ...filters] = rest.split('|').map((part) => part.trim())
  const onlyFilters = filters.every((part) =>
    OUTPUT_FILTERS.has(part.split(/[ \t]/, 1)[0]?.toLowerCase() ?? '')
  )
  return before === '' && onlyFilters && !/[;&\x60$(){}\r\n]/.test(rest)
    ? command.slice(0, start)
    : null
}

/** A view whose output is filtered or saved. The model can write it so that nobody has to be asked; it
 *  is never run in the repaired form. Only Pelago's own CLI uses this rewrite message (`gh` file redirects still ask). */
export function isRewritableOwnCliRead(command: string, scope: OwnCliReadScope): boolean {
  const viewed = withoutOutputHandling(command)
  return (
    viewed !== null &&
    runsOnlyOwnCli(stripShortWaitPrefix(viewed)) &&
    !isOwnCliRead(command, scope) &&
    isOwnCliRead(viewed, scope)
  )
}

/** Matches `pelago <view> --json > <new plain file in own folder>` outside strict mode. */
export function ownCliJsonRedirectToNewFile(
  command: string,
  cwd: string | undefined,
  scope: OwnCliReadScope
): OwnCliJsonRedirectMatch | null {
  return matchOwnCliJsonRedirectToNewFile(command, cwd, scope, ownCliReadFiles)
}

export const OWN_CLI_READ_REWRITE_REASON =
  "Nothing was run. Viewing with Pelago's own commands needs no owner approval, but only without a pipe or a redirect. Leave those out and run it again; its output comes back to you."
