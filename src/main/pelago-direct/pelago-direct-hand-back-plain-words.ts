// Words for a step that is handed back although it reads as a plain one: each says which other way leads there.
import { namesPelagoDataDir } from '../../shared/app-lifecycle/pelago-data-places'
import { isPathWithinFolderCaseAware } from '../bots/pelago-registered-project-filter'
import { showsWhatIsPrivate } from './pelago-cli-command-catalog'
import type { ShellCommand } from './pelago-direct-command-words'
import { showsKey, storesKey } from './pelago-direct-owner-asked-command'
import { allLookFolders, type DirectReadScope } from './pelago-direct-plain-read'
import { sqliteNeedsAnswer } from './pelago-direct-program-classes'
import { EMPLOYEE_MEMORY_PATH_RE } from './pelago-direct-script-boundary'
import { letGoOf, runsOnByItself } from './pelago-direct-start-apart'
import { unplainServerPart } from './pelago-direct-server-looks'
import { isUnsafeShellSearch } from './pelago-direct-shell-search'

export type HandBackLook = {
  command: string
  commands: readonly ShellCommand[]
  scope: DirectReadScope
  cwd?: string
}
/** `when` gives the part it is about, or true when the reason needs none. */
export type HandBackRow = {
  when: (look: HandBackLook) => string | boolean | null | undefined
  what: string
  how: string | ((look: HandBackLook) => string)
}

export type HandBackReason = { what: string; how: string }

export const cut = (text: string): string => text.replace(/\s+/g, ' ').replace(/^(.{87}).{4,}$/, '$1...')

/** The looks of a line run by themselves; the one part that stands in their way is named. */
export function serverReason(command: string): HandBackReason {
  const part = unplainServerPart(command)
  return part === null
    ? {
        what: `Whether \`${cut(command)}\` only looks at the server cannot be told.`,
        how: 'Look with plain commands and full paths, joined by && (ls, cat, wc -l, stat, cmp). Make a change in a command of its own, such as cp or mkdir.'
      }
    : {
        what: `The part \`${cut(part)}\` is no plain look at the server; the other parts are.`,
        how: 'Run them again without it. If your task needs that part, give it as a command of its own.'
      }
}

const targetsOf = (commands: readonly ShellCommand[]): string[] =>
  commands.flatMap(({ targets }) => targets).filter((target) => target !== '/dev/null')

const isIn = (path: string, folders: readonly string[]): boolean =>
  folders.some((folder) =>
    isPathWithinFolderCaseAware(path.replaceAll('\\', '/'), folder.replaceAll('\\', '/'))
  )
const isFullPathElsewhere = (path: string, scope: DirectReadScope): boolean =>
  /^(?:[a-z]:[\\/]|\/\w)/i.test(path) &&
  !namesPelagoDataDir(path) &&
  !isIn(path, allLookFolders(scope))

/** A redirect into a folder the employee may only read. */
function readOnlyTarget({ commands, scope }: HandBackLook): string | undefined {
  const own = [scope.launchDirectory ?? '', ...(scope.writableAllowedDirs ?? [])].filter(Boolean)
  return targetsOf(commands).find((path) => isIn(path, allLookFolders(scope)) && !isIn(path, own))
}

/** The command that shows what is private to others, as it was written. */
function ownView(commands: readonly ShellCommand[], kind: 'conversations' | 'pages'): string | undefined {
  const found = commands.find(
    ({ program, args }) => /^(?:pelago|orca|orca-dev)$/.test(program) && showsWhatIsPrivate(args) === kind
  )
  return found && [found.program, ...found.args].join(' ')
}

/** It gives something away, or changes something there; reading the page would be another step. */
const sendsByHttp = ({ program, args }: ShellCommand): boolean =>
  program === 'curl'
    ? args.some((arg) => /^(?:-[a-zA-Z]*[dFT]|--(?:data|form|upload-file|json)\b)/.test(arg) || /^(?:-X|--request=?)?(?:POST|PUT|PATCH|DELETE)$/i.test(arg))
    : /^(?:wget|iwr|irm)$/.test(program) &&
      args.some((arg) => /^(?:--(?:post|body|method)|-(?:body|infile|form)$)/i.test(arg) || /^(?:post|put|patch|delete)$/i.test(arg))

export const plainWordRows = (passwords: { what: string; how: string }): readonly HandBackRow[] => [
  {
    when: ({ commands }) => ownView(commands, 'conversations'),
    what: '`{}` searches the conversations of everybody on this computer.',
    how: 'Yours are in `pelago bot chats`, and what the company keeps is found with `pelago bot shared-memory search`.'
  },
  {
    when: ({ commands }) => ownView(commands, 'pages'),
    what: '`{}` shows the pages your owner has open.',
    how: 'Open the page you need in your own browser: browser_open, or `pelago bot browser open`.'
  },
  {
    when: ({ command }) => showsKey(command) && !storesKey(command.trim()),
    ...passwords
  },
  {
    when: ({ command }) => letGoOf(command) !== null,
    what: 'It starts a program and lets go of it, so that nobody could see how it goes or end it.',
    how: ({ command, commands, scope }) =>
      `${runsOnByItself(letGoOf(command)!, scope.agent)}${commands.length > 1 ? ' Give the other steps by themselves.' : ''}`
  },
  {
    when: ({ command }) => /^\s*git\s+config\s+(?:--\w+\s+)*(?:--list|-l)\b/.test(command),
    what: 'The whole list of settings can hold passwords.',
    how: 'Ask for the one setting you need, such as `git config --get user.name`.'
  },
  {
    when: ({ commands }) =>
      [...targetsOf(commands), ...(/^(?:mv|move|ren|cp|copy)/.test(commands[0]?.program ?? '') ? commands[0]!.args : [])]
        .find((path) => EMPLOYEE_MEMORY_PATH_RE.test(path) && !path.includes('..')),
    what: '`{}` is part of your memory.',
    how: 'Change it with your file tool, not through the shell.'
  },
  {
    when: readOnlyTarget,
    what: '`{}` is in a folder you may only read.',
    how: 'Write it with your file tool, by its full path; your owner is asked about that place once.'
  },
  {
    when: ({ commands }) => commands.some(({ program, args }) => program === 'sqlite3' && sqliteNeedsAnswer(args)),
    what: 'It may read or write other files than the database it names.',
    how: 'Write the SQL out as the second argument, for this one database only: `sqlite3 my.db "select count(*) from orders"`. Read and write other files with your file tools.'
  },
  {
    when: ({ commands }) => targetsOf(commands).find((path) => /^(?:~|\$|%)/.test(path)),
    what: 'Where `{}` leads is known only while it runs.',
    how: 'Write the full path instead.'
  },
  {
    when: ({ commands }) =>
      commands.some(({ program }) => /^(?:ln|mklink)$/.test(program)) ||
      commands.some(({ program, args }) => /^(?:new-item|ni)$/.test(program) && /link/i.test(args.join(' '))),
    what: 'A link leads somewhere else without showing it.',
    how: 'Copy the file or folder instead, or use it by its full path.'
  },
  {
    when: ({ commands }) =>
      commands
        .filter(({ program }) => /^(?:start|start-process|saps|open|xdg-open|explorer|mshta)$/.test(program))
        .flatMap(({ args }) => args)
        .find((arg) => /^https?:\/\//i.test(arg)),
    what: 'It opens `{}` outside your own browser.',
    how: 'Open it with browser_open, or read it with web_fetch (`pelago bot browser open`, `pelago bot web read`).'
  },
  {
    when: ({ commands }) => commands.length === 1 && sendsByHttp(commands[0]!),
    what: 'What this step sends, or where to, cannot be told.',
    how: 'Write out the address, and the file by its full path in one of your folders (curl --data-binary "@<file>" <address>); your owner is then asked.'
  },
  {
    when: ({ commands }) =>
      commands.length === 1 && /^(?:curl|wget|iwr|irm)$/.test(commands[0]!.program)
        ? commands[0]!.args.find((arg) => /^https?:\/\/[^$`]+$/i.test(arg))
        : null,
    what: 'Reading `{}` needs no shell.',
    how: 'Read it with web_fetch (or `pelago bot web read --url <address>`).'
  },
  {
    when: ({ commands, scope }) =>
      commands.length === 1 &&
      !isUnsafeShellSearch(commands[0]!) &&
      /^(?:rg|e?grep|ag|ack|findstr|select-string|sls)$/.test(commands[0]!.program) &&
      !commands[0]!.args.some((arg) => isFullPathElsewhere(arg, scope)),
    what: 'What this search opens cannot be told.',
    how: ({ scope }) => `Search with the grep tool in one of these folders: ${allLookFolders(scope).join(', ')}.`
  },
  {
    when: ({ commands }) =>
      commands.length === 1 &&
      commands[0]!.program === 'git' &&
      /^(?:-C \S+ )?(?:diff|show|log|status|blame)\b/.test(commands[0]!.args.join(' ')),
    what: 'This look can show passwords, or start a program that the settings of the project name.',
    how: 'Open the files you need with your file tool, or ask git for them by name, such as `git diff -- src/a.ts`.'
  },
  {
    when: ({ commands }) =>
      commands.length > 1 && /^(?:cd|chdir|set-location|pushd)$/.test(commands[0]!.program) ? true : null,
    what: 'Changing the folder and working there in one go cannot be judged.',
    how: 'Give the step by itself with its folder named in it, such as `git -C <folder> status` or `npm --prefix <folder> test`.'
  }
]
