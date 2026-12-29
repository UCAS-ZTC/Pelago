// `pelago bot item add --title X --description-file notes/x.md`: a longer text comes from a file. The command reads
// that file itself, so it runs freely only when the file is an ordinary one of the employee's own.
import { matchGovernedTokens, isSafeSingleGovernedBotCommand } from './pelago-direct-bot-report-command'
import { parseGovernedTokens } from './pelago-direct-command-tokenizer'
import { resolveSandboxedReadPath } from './pelago-direct-path-sandbox'
import { type DirectReadScope, isPlainEmployeeFile } from './pelago-direct-plain-read'

const TEXT_FILE_FLAG_RE = /^--([a-z][a-z-]*)-file$/

/** The files such a command reads; null when it is not one an employee may run freely with these files. */
export function ownTextFilesOf(command: string, scope: DirectReadScope): string[] | null {
  const tokens = parseGovernedTokens(command)
  if (!tokens || scope.actsForOwner !== true) {
    return null
  }
  const files: string[] = []
  const withText = tokens.map((token, index) => {
    const flag = token.wasQuoted ? null : TEXT_FILE_FLAG_RE.exec(token.text)
    if (flag) {
      return { ...token, text: `--${flag[1]}` }
    }
    const before = tokens[index - 1]
    if (before && !before.wasQuoted && TEXT_FILE_FLAG_RE.test(before.text)) {
      files.push(token.text)
      return { ...token, text: 'text' }
    }
    return token
  })
  // `-` is what is typed in, and a shell opens `~` as the home of the computer's user.
  return files.length > 0 &&
    files.every((path) => !/^[-~]/.test(path) && isPlainEmployeeFile(path, scope)) &&
    matchGovernedTokens(withText, true)
    ? files
    : null
}

/** One of Pelago's own commands that the host itself checks: nobody is asked about running it. */
export function isGovernedBotCommand(command: string, scope: DirectReadScope): boolean {
  return isSafeSingleGovernedBotCommand(command) || ownTextFilesOf(command, scope) !== null
}

/** Why the command may not run after all: a file whose name is harmless leads elsewhere. */
export async function textFileRefusal(
  command: string,
  scope: DirectReadScope & { launchDirectory: string }
): Promise<string | null> {
  for (const path of ownTextFilesOf(command, scope) ?? []) {
    try {
      await resolveSandboxedReadPath(scope.launchDirectory, path, scope)
    } catch (error) {
      return `Nothing was run. ${error instanceof Error ? error.message : 'The text file could not be read.'}`
    }
  }
  return null
}
