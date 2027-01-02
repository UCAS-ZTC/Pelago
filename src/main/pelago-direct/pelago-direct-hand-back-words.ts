// What an employee reads when a step was not run and nobody was asked about it: which part could not be told, and
// how to write it so that it runs. The same table serves every engine.
import { posix } from 'node:path'
import {
  isBelowPelagoDataDir,
  namesPelagoDataDir,
  withoutPelagoDataDir
} from '../../shared/app-lifecycle/pelago-data-places'
import { isPathWithinFolderCaseAware } from '../bots/pelago-registered-project-filter'
import type { ExecutionApprovalRequestInput } from './pelago-direct-exec-approval-request'
import { meantPelagoCommands } from './pelago-cli-command-catalog'
import { isShell } from './pelago-direct-command-nesting'
import { reachesProtectedPlace } from './pelago-direct-command-reach'
import { commandReadings, type ShellCommand } from './pelago-direct-command-words'
import { cut, type HandBackLook, type HandBackReason, type HandBackRow, plainWordRows, serverReason } from './pelago-direct-hand-back-plain-words'
import { pageServerVerdict } from './pelago-direct-page-server-verdict'
import { allLookFolders, type DirectReadScope, sharedReadFolders } from './pelago-direct-plain-read'
import { looksUpFilledInName } from './pelago-direct-program-classes'
import { EMPLOYEE_IDENTITY_PATH_RE } from './pelago-direct-script-boundary'
import { inspectScriptsForSheet } from './pelago-direct-script-sheet'
import { namesServerSecret } from './pelago-direct-server-looks'
import { INLINE_NET_RE } from './pelago-direct-shell-boundary-words'
import { isUnsafeShellSearch } from './pelago-direct-shell-search'
import { isUnclassifiedSegmentRisky, runsPipedCode } from './pelago-direct-shell-script-boundary'
import { isSensitiveWorkspaceSecretPath } from './pelago-direct-tool-registry'

const LONGEST_COMMAND = 1200
const START = 'Nothing of this was run, and your owner was not asked.'
const END =
  'If it cannot be done like that, find another way, or say in your report in one plain sentence which step was not done.'

type Reason = HandBackReason

const said = ({ what, how }: Reason): string => `${START} ${what} ${how} ${END}`

const PASSWORDS: Reason = {
  what: 'It reaches passwords or keys. Those stay closed to everybody, with or without a yes.',
  how: 'Use the saved credential by its reference instead: vault_list_credentials shows them, or `pelago bot vault list`.'
}
export const UNSEEN_AFTER_READING_OUTSIDE = said({
  what: 'You read outside content in this turn, so only what can be read to its end runs now, and this starts a program that cannot.',
  how: 'Do it with plain commands or your tools, or leave it for your next turn.'
})
const SIGN_IN = 'Signing in is for your owner alone.'
/** What no yes opens. */
export const CLOSED_TO_EVERYBODY: readonly string[] = [PASSWORDS.what, SIGN_IN]
const SIGN_IN_RE =
  /\b(?:gh|glab)\s+auth\s+(?!status)|\b(?:npm|pnpm|yarn|docker|podman|az|vercel|netlify|wrangler|huggingface-cli|hf)\s+(?:login|adduser|token)\b|\b(?:gcloud\s+auth|aws\s+(?:configure|sso))\b/i
const ENCODED_RE =
  /\bfrombase64string\b|\bbase64\b[^|\n]*\s(?:-d|--decode)\b|\b(?:powershell|pwsh)\b[^;&|\n]*\s[-/]e(?!ncoding\b)(?:c|n\w*)?\s|(?:^|[\s;&|(])(?:eval|iex|invoke-expression)\b/i
const PASSWORD_VARIABLE_RE =
  /\$\{?(?:env:)?\w*(?:api_?key|token|secret|passw(?:or)?d|credential)|(?:^|[\s;|&(])(?:printenv|cmdkey|get-credential|env)(?=$|[\s;|&)])|\benv:(?=$|[\s;|)\\*])|\/environ\b/i
const CONTROL_RE =
  /(?:^|[\s;({])((?:foreach(?:-object)?|for|while|if|switch|try|function|%)\s*[({[]|(?:for|while|if|until)\s[^;\n]*;\s*(?:do|then)\b)/i
const UNKNOWN_PLACE_RE = /^(?:~(?:$|[\\/])|\$\{?[a-z_]|%\w+%)/i

const wordsOf = (command: ShellCommand): string[] => [
  ...command.values,
  ...command.args,
  ...command.targets
]

/** The first word of the command that leads to a place which is not the employee's; out of a line of code only the
 *  path itself. */
function protectedWord(
  commands: readonly ShellCommand[],
  scope: DirectReadScope,
  cwd?: string
): string | null {
  for (const command of commands) {
    const words = [...wordsOf(command), ...command.code]
    for (const word of [
      ...words.flatMap((text) => (/["'\n]/.test(text) ? text.split(/["'\n]+/) : [])),
      ...words
    ]) {
      const alone = { ...command, args: [word], values: [], targets: [], code: [] }
      if (/[\\/.~$%]/.test(word) && reachesProtectedPlace([alone], scope, cwd)) {
        return word
      }
    }
  }
  return null
}

/** A full path outside every folder the employee has. */
function outsideWord(commands: readonly ShellCommand[], scope: DirectReadScope): string | null {
  const folders = allLookFolders(scope)
  const words = commands.flatMap(({ targets, args, program }) =>
    program === 'test-path' ? targets : [...targets, ...args]
  )
  return (
    words.find(
      (word) =>
        /^(?:[a-z]:[\\/]|\/\w[^/]*\/)/i.test(word) &&
        word !== '/dev/null' &&
        !folders.some((folder) => isPathWithinFolderCaseAware(word.replaceAll('\\', '/'), folder))
    ) ?? null
  )
}

function placeReason(word: string, scope: DirectReadScope): Reason {
  const isKey = isSensitiveWorkspaceSecretPath(withoutPelagoDataDir(word.replaceAll('\\', '/')))
  if (UNKNOWN_PLACE_RE.test(word) && !isKey) {
    const what = `Where \`${cut(word)}\` leads is known only while it runs.`
    return { what, how: 'Write the full path instead.' }
  }
  if (isKey || !namesPelagoDataDir(word)) {
    return PASSWORDS
  }
  const shared = sharedReadFolders(scope)[0]
  return {
    what: `\`${cut(word)}\` belongs to Pelago itself or to a colleague.`,
    how: `Open the saved output of an earlier step with your file tool, by its full path. What a colleague made is in the shared folder${shared ? ` ${shared}` : ''}; ask them for anything else.`
  }
}

type Look = HandBackLook
type Row = HandBackRow

/** What is unclear, and how to write it. The first row that fits is told; `{}` stands for the part. */
const TABLE: readonly Row[] = [
  {
    when: ({ command }) => SIGN_IN_RE.test(command),
    what: SIGN_IN,
    how: 'Use a saved credential (`pelago bot vault list` shows them), or tell your owner in your report which sign-in is missing.'
  },
  {
    when: ({ commands }) => ownCommand(commands, (args) => meantPelagoCommands(args) !== null),
    what: 'There is no command `{}`.',
    how: ({ commands }) => {
      const meant = commands.flatMap(({ program, args }) =>
        OWN_CLI_RE.test(program) ? (meantPelagoCommands(args) ?? []) : []
      )
      return `${meant.length > 0 ? `Close to it: ${meant.map((key) => `\`pelago ${key}\``).join(', ')}. ` : ''}\`pelago --help\` lists all.`
    }
  },
  {
    when: ({ command }) => PASSWORD_VARIABLE_RE.test(command),
    what: PASSWORDS.what,
    how: ({ commands }) =>
      `${commands.length > 1 ? 'Leave that part out and run the rest by itself. ' : ''}${PASSWORDS.how}`
  }
]
const TABLE_AFTER_PLACES: readonly Row[] = [
  ...plainWordRows(PASSWORDS),
  {
    when: ({ commands }) =>
      commands.some((part) => wordsOf(part).some((named) => EMPLOYEE_IDENTITY_PATH_RE.test(named))),
    what: 'It touches the files that say who you are.',
    how: 'Change those with your file tool, one edit at a time.'
  },
  {
    when: ({ commands }) => ownCommand(commands, () => true),
    what: "Pelago's own commands run without asking when each stands by itself.",
    how: 'Leave out pipes, redirects, variables and other commands; the whole output comes back to you.'
  },
  {
    when: ({ commands }) => commands.some(({ program }) => program === 'ssh'),
    what: 'It reaches another computer.',
    how: 'Use your server tool for that: server_run, or `pelago bot server run`.'
  },
  {
    when: ({ commands }) => commands.some(isUnsafeShellSearch),
    what: 'A search through everything also opens files with passwords.',
    how: 'Name the kind of file and the folder, such as `rg -n word -g "*.md" folder`, or list only the names with `rg -l word folder`.'
  },
  {
    when: ({ command }) => ENCODED_RE.test(command),
    what: 'It hides what it runs.',
    how: 'Write the command itself, in plain words.'
  },
  {
    when: ({ commands }) =>
      commands.some(({ code, args }) =>
        [...code, ...args].some((text) => /[\s(]/.test(text) && INLINE_NET_RE.test(text))
      ),
    what: 'It goes to the network from inside a piece of code.',
    how: 'Read a page with web_fetch (or `pelago bot web read`); to send something, use one plain curl command that shows the address.'
  },
  {
    when: ({ commands }) => commands.some(looksUpFilledInName),
    what: 'The name it looks up is filled in only while it runs.',
    how: 'Write the name itself, such as `nslookup example.com`.'
  },
  {
    when: ({ commands }) => commands.some(runsPipedCode),
    what: 'It runs whatever comes through the pipe, unseen.',
    how: 'Save that to a file in your own folder, read it, and write out the commands you need.'
  },
  {
    when: ({ commands }) =>
      commands.find(
        ({ program, args }) =>
          isShell(program) && args.some((arg) => /^(?:-\w*c|-command|\/c)$/i.test(arg))
      )?.program,
    what: '`{}` starts a second shell inside this one.',
    how: 'Write the inner command by itself.'
  },
  {
    when: ({ commands, scope }) => outsideWord(commands, scope),
    what: '`{}` is outside your folders.',
    how: ({ scope }) =>
      `Keep your own files in ${scope.launchDirectory ?? 'your own folder'}. To read one file elsewhere, open just that file by its full path; your owner is asked about that place once.`
  },
  {
    when: ({ command, scope, cwd }) =>
      inspectScriptsForSheet(command, { scope, cwd }).find(({ path }) => path !== undefined)?.path,
    what: '`{}` deletes, sends or starts something by itself.',
    how: 'Do that part in a plain command outside the script, so that it can be judged on its own.'
  },
  {
    when: ({ command }) => {
      const [, start] = CONTROL_RE.exec(command) ?? []
      return start && command.slice(command.indexOf(start))
    },
    what: 'The part `{}` cannot be judged before it runs.',
    how: 'Write the steps one after the other as plain commands with full paths, or save them as a script in your own folder and start that.'
  },
  {
    when: ({ command }) => /\$\w+\s*=[^=][^;\n]*/.exec(command)?.[0],
    what: 'What `{}` holds is known only while it runs.',
    how: 'Write every path in full, without variables.'
  },
  {
    when: ({ commands, scope, cwd }) =>
      lineOf(
        commands.find((part) => isUnclassifiedSegmentRisky(part, scope, cwd)) ?? commands[0]
      ) ?? 'this command',
    what: 'What `{}` would do cannot be told for certain.',
    how: 'Do one thing at a time, in a plain command that names every file or address in full, or use one of your tools for it.'
  }
]

const OWN_CLI_RE = /^(?:pelago|orca|orca-dev)$/
const lineOf = (part: ShellCommand | undefined): string | undefined =>
  part && [part.program, ...part.args].join(' ')
const ownCommand = (
  commands: readonly ShellCommand[],
  fits: (args: string[]) => boolean
): string | undefined =>
  lineOf(commands.find(({ program, args }) => OWN_CLI_RE.test(program) && fits(args)))

function firstRow(table: readonly Row[], look: Look): Reason | null {
  for (const { when, what, how } of table) {
    const found = when(look)
    if (found) {
      return {
        what: what.replace('{}', () => cut(String(found))),
        how: typeof how === 'string' ? how : how(look)
      }
    }
  }
  return null
}

function reasonOf(command: string, scope: DirectReadScope, cwd: string | undefined): Reason {
  if (command.length > LONGEST_COMMAND) {
    return {
      what: `The command is ${command.length} characters long, too long to be checked.`,
      how: 'Split it into a few short commands, or save it as a script in your own folder and start that.'
    }
  }
  const server = pageServerVerdict(command, cwd, scope)
  if (server?.kind === 'write-again') {
    return server
  }
  const commands = (commandReadings(command)[0]?.commands ?? []).filter(
    ({ program }) => program !== ''
  )
  const look = { command, commands, scope, cwd }
  const outside = outsideWord(commands, scope)
  const place =
    protectedWord(commands, scope, cwd) ??
    (outside && isBelowPelagoDataDir(outside) ? outside : null)
  return (
    firstRow(TABLE, look) ??
    (place === null ? firstRow(TABLE_AFTER_PLACES, look)! : placeReason(place, scope))
  )
}

export function handBackWords(
  request: Pick<
    ExecutionApprovalRequestInput,
    'action' | 'command' | 'cwd' | 'boundary' | 'targetPath' | 'displayPath' | 'argsPreview'
  >,
  scope: DirectReadScope
): string {
  if (request.action === 'exec.server') {
    const command = request.command ?? ''
    return said(namesServerSecret(command || request.argsPreview) ? PASSWORDS : serverReason(command))
  }
  if (request.command?.trim()) {
    return said(reasonOf(request.command.trim(), scope, request.cwd))
  }
  if (request.boundary === 'secret') {
    return said(placeReason(request.targetPath ?? request.displayPath ?? '', scope))
  }
  return said({
    what: 'What this step would do cannot be told from the request.',
    how: 'Use a plain command or a file tool that names every file in full; in a web page, take a fresh look first and click an element that has a name.'
  })
}

/** For a helper file put outside every folder the employee has. */
export function outsidePlaceWords(path: string, scope: DirectReadScope): string {
  const own = (scope.launchDirectory ?? '').replaceAll('\\', '/').replace(/\/+$/, '')
  return said({
    what: `${path} is outside your folders, and your owner did not name that place.`,
    how: `Save it in your own folder instead: ${own}/${posix.basename(path.replaceAll('\\', '/'))}.`
  })
}

/** One question for all of them, not one for each. */
export function othersFilesWords(path: string): string {
  const form = /^[a-z]:/i.test(path) ? `Remove-Item -LiteralPath "${path}","<the next one>"` : `rm "${path}" "<the next one>"`
  return said({
    what: `${path} is not yours alone, so your owner decides about it.`,
    how: `Name every file you mean to delete in one shell command, and they are asked once for all: ${form}.`
  })
}
