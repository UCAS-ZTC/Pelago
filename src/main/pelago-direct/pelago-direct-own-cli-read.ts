// Viewing through Pelago's own commands (`pelago bot chats`, `pelago automations list`, ...) needs nobody's
// approval, in any chat. What counts as viewing is the list a look-around run is held to.
import {
  codexCommandShells,
  lookAroundShellDecision,
  type ReadOnlySessionMode,
  runsOnlyOwnCli,
  runsOnlyOwnCliOrGh
} from '../bots/bot-look-around-policy'

type OwnCliReadScope = {
  actsForOwner?: boolean
  platform?: NodeJS.Platform
  readOnlyMode?: ReadOnlySessionMode | null
}

/** Whether every part of the command only views, in every shell it may run in. `gh` contacts GitHub
 *  as the owner, so it counts only in a look, which nobody watches and which may read nothing else. */
export function isOwnCliRead(command: string, scope: OwnCliReadScope): boolean {
  const runsOnlyAllowedPrograms =
    scope.readOnlyMode === 'look-around' ? runsOnlyOwnCliOrGh : runsOnlyOwnCli
  return (
    scope.actsForOwner === true &&
    runsOnlyAllowedPrograms(command) &&
    lookAroundShellDecision(command, codexCommandShells(scope.platform)).decision === 'allow'
  )
}

/** Programs that only cut, sort or lay out what a command printed. */
const OUTPUT_FILTERS: ReadonlySet<string> = new Set(
  (
    'head tail grep sort uniq wc cat less more jq findstr ' +
    'select-object select-string sort-object measure-object out-string out-file ' +
    'format-table format-list convertfrom-json'
  ).split(' ')
)

/** The command before its output is piped into plain filters or redirected; null when anything else
 *  follows, since that is more than a view. */
function withoutOutputHandling(command: string): string | null {
  const start = command.search(/\d?>|\|/)
  if (start === -1) {
    return command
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

/** A view whose output is filtered or saved, or whose text is in double quotes. The model can write
 *  it so that nobody has to be asked; it is never run in the repaired form. */
export function isRewritableOwnCliRead(command: string, scope: OwnCliReadScope): boolean {
  const viewed = withoutOutputHandling(command)?.replace(
    /(?<=[ \t])"([^"'$\x60\\]*)"(?=[ \t]|$)/g,
    "'$1'"
  )
  return viewed !== undefined && !isOwnCliRead(command, scope) && isOwnCliRead(viewed, scope)
}

export const OWN_CLI_READ_REWRITE_REASON =
  "Nothing was run. Viewing with Pelago's own commands needs no owner approval, but only without a pipe, a redirect or double quotes. Leave those out, put text in 'single quotes' and run it again; its output comes back to you."
