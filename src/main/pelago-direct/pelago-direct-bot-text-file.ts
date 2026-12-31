// `pelago bot item add --title X --description-file notes/x.md`: a longer text comes from a file. The command reads
// that file itself, so it runs freely only when the file is an ordinary one of the employee's own.
import { matchCatalogHostCommand } from './pelago-cli-host-command'
import { matchGovernedCollabCommand } from './pelago-direct-bot-collab-commands'
import { matchGovernedTokens, isSafeSingleGovernedBotCommand } from './pelago-direct-bot-report-command'
import { parseGovernedTokens } from './pelago-direct-command-tokenizer'
import { employeeToolCommandFiles } from './pelago-direct-engine-commands'
import { matchGovernedEventRuleFileCommand } from './pelago-direct-event-rule-file'
import { judgeOwnCliChain, splitOwnCliChain } from './pelago-direct-governed-chain'
import { ownFileMove } from './pelago-direct-own-file-moves'
import {
  resolveSandboxedDirPath,
  resolveSandboxedReadPath,
  resolveSandboxedWritePath
} from './pelago-direct-path-sandbox'
import { type DirectReadScope, isPlainCommandFilePath } from './pelago-direct-plain-read'
import type { GovernedParsedToken } from './pelago-direct-worker-command'

const TEXT_FILE_FLAG_RE = /^--([a-z][a-z-]*)-file$/

/** The files such a command reads; null when it is not one an employee may run freely with these files. */
export function ownTextFilesOf(command: string, scope: DirectReadScope): string[] | null {
  const tokens = parseGovernedTokens(command)
  if (!tokens || scope.actsForOwner !== true) {
    return null
  }
  const files: string[] = []
  const withText: GovernedParsedToken[] = []
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!
    const flag = token.wasQuoted ? null : TEXT_FILE_FLAG_RE.exec(token.text)
    if (flag) {
      const next = tokens[i + 1]
      if (!next) {
        return null
      }
      files.push(next.text)
      withText.push({ ...token, text: `--${flag[1]}` }, { ...next, text: 'text' })
      i += 1
      continue
    }
    const eqIdx = token.text.indexOf('=')
    if (eqIdx > 0 && (!token.wasQuoted || token.firstQuoteOffset > eqIdx)) {
      const eqFlag = TEXT_FILE_FLAG_RE.exec(token.text.slice(0, eqIdx))
      if (eqFlag) {
        files.push(token.text.slice(eqIdx + 1))
        withText.push({ text: `--${eqFlag[1]}=text`, wasQuoted: false, firstQuoteOffset: -1 })
        continue
      }
    }
    withText.push(token)
  }
  // `-` is what is typed in, and a shell opens `~` as the home of the computer's user.
  return files.length > 0 &&
    files.every((path) => path.length > 0 && !/^[-~]/.test(path) && isPlainCommandFilePath(path, scope, 'read')) &&
    matchGovernedTokens(withText, true)
    ? files
    : null
}

/** Pelago's own commands that the host itself checks, one or several in a line: nobody is asked about running them. */
export function isGovernedBotCommand(command: string, scope: DirectReadScope): boolean {
  return (
    isSingleGovernedBotCommand(command, scope) ||
    judgeOwnCliChain(command, scope, (part) =>
      isSingleGovernedBotCommand(part, scope) ? { opens: [], strictModeAllowed: true } : null
    ) !== null
  )
}

function isSingleGovernedBotCommand(command: string, scope: DirectReadScope): boolean {
  if (ownTextFilesOf(command, scope) !== null) {
    return true
  }
  if (matchGovernedCollabCommand(command, scope, { includeOtherEngineOnly: false }) !== null) {
    return true
  }
  if (matchCatalogHostCommand(command, scope) !== null) {
    return true
  }
  if (matchGovernedEventRuleFileCommand(command, scope) !== null) {
    return true
  }
  const toolFiles = employeeToolCommandFiles(command, scope)
  if (toolFiles !== undefined) {
    return toolFiles !== null
  }
  return isSafeSingleGovernedBotCommand(command)
}

/** Why the command may not run after all: a file whose name is harmless leads elsewhere. */
export async function textFileRefusal(
  command: string,
  scope: DirectReadScope & {
    launchDirectory: string
    isBotHomeSession?: boolean
    isBotSession?: boolean
    isStructuredWorkerSession?: boolean
  },
  cwd?: string
): Promise<string | null> {
  for (const part of splitOwnCliChain(command) ?? []) {
    const refusal = await textFileRefusal(part, scope, cwd)
    if (refusal) {
      return refusal
    }
  }
  const toolFiles = employeeToolCommandFiles(command, scope)
  const fileMove = ownFileMove(command, cwd, {
    ...scope,
    isBotSession: scope.isBotSession ?? scope.isBotHomeSession === true
  })
  const collabOpens = [
    ...(matchGovernedCollabCommand(command, scope, { includeOtherEngineOnly: false })?.opens ?? []),
    ...(matchCatalogHostCommand(command, scope)?.opens ?? []),
    ...(matchGovernedEventRuleFileCommand(command, scope)?.opens ?? [])
  ]
  const readPaths = [
    ...(ownTextFilesOf(command, scope) ?? []),
    ...collabOpens,
    ...(toolFiles?.readPaths ?? []),
    ...(fileMove?.kind === 'copy' && fileMove.from ? [fileMove.from] : [])
  ]
  const readScope =
    fileMove?.kind === 'copy' || collabOpens.length > 0
      ? {
          ...scope,
          readonlyAllowedDirs: [
            ...(scope.readonlyAllowedDirs ?? []),
            ...(scope.subordinateHomes ?? []),
            ...(scope.sessionTempDirs ?? [])
          ]
        }
      : scope
  for (const path of readPaths) {
    try {
      await resolveSandboxedReadPath(scope.launchDirectory, path, readScope)
    } catch (error) {
      return `Nothing was run. ${error instanceof Error ? error.message : 'The text file could not be read.'}`
    }
  }
  const writePaths = [
    ...(toolFiles?.writePaths ?? []),
    ...(fileMove?.kind === 'move' && fileMove.from ? [fileMove.from] : []),
    ...(fileMove && !(fileMove.kind === 'mkdir' && fileMove.toIsExistingDir) ? [fileMove.to] : [])
  ]
  for (const path of writePaths) {
    try {
      await resolveSandboxedWritePath(scope.launchDirectory, path, scope)
    } catch (error) {
      return `Nothing was run. ${error instanceof Error ? error.message : 'The output file cannot be written here.'}`
    }
  }
  if (fileMove?.kind === 'mkdir' && fileMove.toIsExistingDir) {
    try {
      await resolveSandboxedDirPath(scope.launchDirectory, fileMove.to, scope)
    } catch (error) {
      return `Nothing was run. ${error instanceof Error ? error.message : 'The target folder cannot be used here.'}`
    }
  }
  return null
}
