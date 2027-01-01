// Host-governed Pelago CLI command recognition for non-Direct engines (Antigravity & Codex).
import type { DirectReadScope } from '../pelago-direct/pelago-direct-plain-read'
import { matchCatalogHostCommand } from '../pelago-direct/pelago-cli-host-command'
import {
  isStrictModeNativeEquivalentCommand,
  matchGovernedCollabCommand
} from '../pelago-direct/pelago-direct-bot-collab-commands'
import { isSafeSingleGovernedBotCommand } from '../pelago-direct/pelago-direct-bot-report-command'
import { ownTextFilesOf } from '../pelago-direct/pelago-direct-bot-text-file'
import { matchGovernedEventRuleFileCommand } from '../pelago-direct/pelago-direct-event-rule-file'
import {
  employeeToolCommandFiles,
  matchGovernedReplyOrWorkflowFiles
} from '../pelago-direct/pelago-direct-engine-commands'
import { judgeOwnCliChain } from '../pelago-direct/pelago-direct-governed-chain'

/** Pelago's own commands that the host checks itself when they arrive, as it does for the tools of the same
 *  names: a report, a message to a colleague, starting a workflow, sending a file. One or several in a line. */
export function hostGovernedCommand(
  command: string,
  scope: DirectReadScope
): { opens: string[]; strictModeAllowed: boolean } | null {
  return (
    singleHostGovernedCommand(command, scope) ??
    judgeOwnCliChain(command, scope, (part) => singleHostGovernedCommand(part, scope))
  )
}

function singleHostGovernedCommand(
  command: string,
  scope: DirectReadScope
): { opens: string[]; strictModeAllowed: boolean } | null {
  const collab = matchGovernedCollabCommand(command, scope, { includeOtherEngineOnly: true })
  if (collab) {
    return collab
  }
  const hostCmd = matchCatalogHostCommand(command, scope)
  if (hostCmd) {
    return hostCmd
  }
  const eventRuleFile = matchGovernedEventRuleFileCommand(command, scope)
  if (eventRuleFile) {
    return { opens: eventRuleFile.opens, strictModeAllowed: false }
  }
  const files = ownTextFilesOf(command, scope)
  if (files) {
    return { opens: files, strictModeAllowed: isStrictModeNativeEquivalentCommand(command) }
  }
  const toolFiles = employeeToolCommandFiles(command, scope)
  if (toolFiles !== undefined) {
    return toolFiles ? { opens: toolFiles.opens, strictModeAllowed: true } : null
  }
  const replyOrWorkflow = matchGovernedReplyOrWorkflowFiles(command, scope)
  if (replyOrWorkflow) {
    return { opens: replyOrWorkflow.opens, strictModeAllowed: true }
  }
  return isSafeSingleGovernedBotCommand(command)
    ? { opens: [], strictModeAllowed: isStrictModeNativeEquivalentCommand(command) }
    : null
}
