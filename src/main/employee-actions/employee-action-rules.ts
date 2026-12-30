// The one answer to what an employee on another engine wants to do. The rules are Pelago Direct's own: the same
// permission check and the same company rules are asked about the same action. Only what they say to a model
// that has file tools ("use read_file instead") is answered here, since another engine has none.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { botCommandRewriteReason } from '../pelago-direct/pelago-direct-bot-command-rewrite'
import { inspectEmployeeToolCommandFiles } from '../pelago-direct/pelago-direct-engine-commands'
import {
  classifyExecutionGovernanceGate,
  type ExecutionGovernanceDecision
} from '../pelago-direct/pelago-direct-governance-policy'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import {
  isRewritableOwnCliRead,
  OWN_CLI_READ_REWRITE_REASON
} from '../pelago-direct/pelago-direct-own-cli-read'
import { countingReason } from '../pelago-direct/pelago-direct-count-command'
import { ownFileMove } from '../pelago-direct/pelago-direct-own-file-moves'
import { ownFilesOfPatternDelete } from '../pelago-direct/pelago-direct-own-pattern-delete'
import { ownFilesOfScriptDelete } from '../pelago-direct/pelago-direct-script-delete'
import { isPureCalculation, nodeSumRedirectReason } from '../pelago-direct/pelago-direct-pure-calculation'
import { readOnlyPythonCommandOpens } from '../pelago-direct/pelago-direct-python-fs-check'
import { formatAllowedFoldersRefusal } from '../pelago-direct/pelago-direct-path-refusal'
import { type DirectReadScope, pathMatchesAllowedFile } from '../pelago-direct/pelago-direct-plain-read'
import { publicWebShellRedirectReason } from '../pelago-direct/pelago-direct-public-web-shell'
import type { PelagoDirectPermissionMode } from '../pelago-direct/pelago-direct-tool-definitions'
import { classifyDirectToolPolicy } from '../pelago-direct/pelago-direct-tool-policy'
import type { EmployeeAction } from './employee-action'
import { mcpMetaForEmployeeTool } from './employee-action-mcp-meta'
import { resolveOwnShellFileWrite } from './employee-shell-file-write'
import {
  deletedOwnFiles,
  filteredOwnViewOpens,
  hostGovernedCommand,
  lookAtCompanyData,
  pathInFolders,
  shellLook,
  showsFilesOfGit
} from './employee-shell-looks'

export type EmployeeActionScope = DirectReadScope & {
  governancePolicy: PelagoGovernancePolicy
  permissionMode: PelagoDirectPermissionMode
  /** A step of a workflow in a separate copy of the project, which Pelago Direct treats as a worker's. */
  isIsolatedStep: boolean
  isIsolatedGitWorktree?: boolean
  webAccessPolicy?: PelagoWebAccessPolicy
  secrets?: readonly string[]
  platform?: NodeJS.Platform
  extraShadowNames?: readonly string[]
  /** The engine and its start, so that an approval of a tool ends when the engine starts again. */
  engine: string
  generation: string
}

/** One step for the rules: the native tool it amounts to. */
export type EmployeeToolCall = {
  tool: string
  args: Record<string, unknown>
  mcpMeta?: PelagoDirectMcpToolMeta
}

export type EmployeeActionVerdict =
  /** `opens` / `writes`: files whose real place must still be looked up before it runs. `call` when a tool does it. */
  | {
      answer: 'pass'
      opens: readonly string[]
      writes?: readonly string[]
      isEmployeeToolCommand?: boolean
      call?: EmployeeToolCall
    }
  | { answer: 'refuse'; reason: string }
  | { answer: 'ask'; call: EmployeeToolCall }
  /** The company's rules leave it to the chat's own permission setting. */
  | { answer: 'ask-in-chat'; call?: EmployeeToolCall }
  /** Nothing the rules can judge; the owner sees the request as it came. */
  | { answer: 'ask-as-is'; label: string; detail: string; command?: string }

function judgeCall(
  call: EmployeeToolCall,
  scope: EmployeeActionScope,
  opens: readonly string[]
): EmployeeActionVerdict {
  const gate: ExecutionGovernanceDecision = classifyExecutionGovernanceGate({
    ...scope,
    toolName: call.tool,
    args: call.args,
    isCompanyBot: true,
    isStructuredWorkerSession: scope.isIsolatedStep,
    // Its writes are not all seen here, so a check that runs project code counts as run after a write.
    hasSessionFileWrites: true,
    actsForOwner: true,
    isAuthorizedSharedDeliverableWrite: false,
    vaultSecrets: scope.secrets,
    onOtherEngine: true,
    ...(call.mcpMeta ? { mcpMeta: call.mcpMeta } : {})
  })
  if (gate.mode === 'deny') {
    return { answer: 'refuse', reason: gate.reason }
  }
  if (gate.mode === 'governance_proposal') {
    return { answer: 'ask', call }
  }
  const policy = classifyDirectToolPolicy(call.tool, call.args, {
    ...scope,
    interactionMode: 'default',
    readOnlyMode: null,
    alwaysAllowed: new Set(),
    isBotSession: !scope.isIsolatedStep,
    isStructuredWorkerSession: scope.isIsolatedStep,
    hasSessionFileWrites: true,
    actsForOwner: true,
    ...(call.mcpMeta ? { mcpToolMeta: new Map([[call.tool, call.mcpMeta]]) } : {})
  })
  return policy.decision === 'allow'
    ? { answer: 'pass', opens, call }
    : { answer: 'ask-in-chat', call }
}

/** One action comes to one answer, except when it names several files. */
function judgeCommand(
  action: Extract<EmployeeAction, { kind: 'command' }>,
  scope: EmployeeActionScope,
  allowShellFileWrite = true
): readonly EmployeeActionVerdict[] {
  const command = action.command.trim()
  const asItIs = { answer: 'ask-as-is', label: command, detail: command, command } as const
  const shellWrite = allowShellFileWrite
    ? resolveOwnShellFileWrite(command, action.cwd, scope)
    : null
  if (shellWrite) {
    const writeVerdicts = judgePaths([shellWrite.path], 'write_file', scope)
    if (!shellWrite.restCommand) {
      return writeVerdicts
    }
    const writtenName = shellWrite.path.replaceAll('\\', '/').split('/').at(-1) ?? ''
    const restScope = writtenName
      ? { ...scope, extraShadowNames: [...(scope.extraShadowNames ?? []), writtenName] }
      : scope
    return [
      ...writeVerdicts,
      ...judgeCommand({ kind: 'command', command: shellWrite.restCommand, cwd: action.cwd }, restScope, false)
    ]
  }
  const fileMove = ownFileMove(command, action.cwd, {
    ...scope,
    isBotSession: !scope.isIsolatedStep,
    isStructuredWorkerSession: scope.isIsolatedStep
  })
  if (fileMove) {
    const call: EmployeeToolCall = {
      tool: 'run_shell',
      args: { command, ...(action.cwd ? { cwd: action.cwd } : {}) }
    }
    const opens = [
      ...(fileMove.kind === 'copy' && fileMove.from ? [fileMove.from] : []),
      ...(fileMove.kind === 'mkdir' && fileMove.toIsExistingDir ? [fileMove.to] : [])
    ]
    const writes = [
      ...(fileMove.kind === 'move' && fileMove.from ? [fileMove.from] : []),
      ...(fileMove.kind === 'mkdir' && fileMove.toIsExistingDir ? [] : [fileMove.to])
    ]
    const verdict = judgeCall(call, scope, opens)
    return [verdict.answer === 'pass' ? { ...verdict, writes } : verdict]
  }
  const showsFiles = !scope.isIsolatedStep && showsFilesOfGit(command)
  const look = showsFiles ? null : shellLook(command, action.cwd, scope)
  const filteredView = look ? null : filteredOwnViewOpens(command, scope)
  if (look || filteredView) {
    return [{ answer: 'pass', opens: look ?? filteredView ?? [] }]
  }
  const webRead = publicWebShellRedirectReason(command, scope, true)
  if (webRead) {
    return [{ answer: 'refuse', reason: webRead }]
  }
  const companyData = lookAtCompanyData(command, action.cwd, scope)
  if (companyData !== null) {
    const reason = formatAllowedFoldersRefusal({
      ...scope,
      rawPath: companyData,
      access: 'read',
      launchDirectory: scope.launchDirectory ?? ''
    })
    return [{ answer: 'refuse', reason: `Nothing was run. ${reason}` }]
  }
  const toolCheck = inspectEmployeeToolCommandFiles(command, scope)
  if (toolCheck && toolCheck.ok) {
    return [
      {
        answer: 'pass',
        opens: toolCheck.readPaths,
        writes: toolCheck.writePaths,
        isEmployeeToolCommand: true
      }
    ]
  }
  if (toolCheck && !toolCheck.ok) {
    return [{ answer: 'refuse', reason: toolCheck.reason }]
  }
  const governed = hostGovernedCommand(command, scope)
  if (governed && (scope.governancePolicy !== 'approval' || governed.strictModeAllowed)) {
    return [{ answer: 'pass', opens: governed.opens }]
  }
  // Nothing in it is for the owner to judge; the employee's rules say how to write it again.
  if (isRewritableOwnCliRead(command, scope)) {
    return [{ answer: 'refuse', reason: OWN_CLI_READ_REWRITE_REASON }]
  }
  const rewrite =
    scope.governancePolicy === 'approval' ? null : botCommandRewriteReason(command, scope)
  if (rewrite) {
    return [{ answer: 'refuse', reason: rewrite }]
  }
  const hint = nodeSumRedirectReason(command) ?? countingReason(command, true)
  if (hint) {
    return [{ answer: 'refuse', reason: hint }]
  }
  const scriptDelete = ownFilesOfScriptDelete(command, action.cwd, scope)
  const deleted =
    ownFilesOfPatternDelete(command, action.cwd, scope) ??
    deletedOwnFiles(command, action.cwd, scope) ??
    scriptDelete?.files ??
    null
  if (deleted) {
    if (deleted.length === 0) {
      const folder = pathInFolders(action.cwd ?? '.', scope.launchDirectory ?? '', [scope.launchDirectory ?? ''])
      const opens = scriptDelete
        ? [...new Set([...(folder ? [folder] : []), ...scriptDelete.opens])]
        : folder
          ? [folder]
          : []
      return folder ? [{ answer: 'pass', opens }] : [asItIs]
    }
    const deleteVerdicts = judgePaths(deleted, 'delete_file', scope)
    const extraReads = scriptDelete?.opens.filter((p) => !deleted.includes(p)) ?? []
    return extraReads.length > 0
      ? [...deleteVerdicts, { answer: 'pass', opens: extraReads }]
      : deleteVerdicts
  }
  const isElsewhere =
    action.cwd !== undefined &&
    pathInFolders(action.cwd, scope.launchDirectory ?? '', writableFolders(scope)) === null
  const shadowedCalc =
    Boolean(scope.extraShadowNames?.length) &&
    ((isPureCalculation(command, scope.launchDirectory, action.cwd) &&
      !isPureCalculation(command, scope.launchDirectory, action.cwd, scope.extraShadowNames)) ||
      (readOnlyPythonCommandOpens(command, { ...scope, cwd: action.cwd, extraShadowNames: undefined }) !== null &&
        readOnlyPythonCommandOpens(command, { ...scope, cwd: action.cwd }) === null))
  // The rules let git show files because Pelago Direct leaves the secret ones out; here nobody does.
  return command === '' || isElsewhere || showsFiles || shadowedCalc
    ? [asItIs]
    : [
        judgeCall(
          { tool: 'run_shell', args: { command, ...(action.cwd ? { cwd: action.cwd } : {}) } },
          scope,
          []
        )
      ]
}

function writableFolders(scope: EmployeeActionScope): string[] {
  return [scope.launchDirectory ?? '', ...(scope.writableAllowedDirs ?? [])]
}

const LABEL: Readonly<Record<string, string>> = {
  read_file: 'Read',
  write_file: 'Write',
  delete_file: 'Delete'
}

function judgePaths(
  paths: readonly string[],
  tool: 'read_file' | 'write_file' | 'delete_file',
  scope: EmployeeActionScope
): readonly EmployeeActionVerdict[] {
  const folders =
    tool === 'read_file'
      ? [...writableFolders(scope), ...(scope.readonlyAllowedDirs ?? [])]
      : writableFolders(scope)
  return paths.map((path) =>
    pathInFolders(path, scope.launchDirectory ?? '', folders) === null &&
    (tool !== 'read_file' || pathMatchesAllowedFile(path, scope) === null)
      ? { answer: 'ask-as-is', label: `${LABEL[tool]} ${path}`, detail: path }
      : judgeCall({ tool, args: { path } }, scope, [path])
  )
}

/** Pass, ask or refuse, by the rules of Pelago Direct: one answer for each thing the request does. The turn is
 *  known to act for the owner. */
export function judgeEmployeeAction(
  action: EmployeeAction,
  scope: EmployeeActionScope
): readonly EmployeeActionVerdict[] {
  const verdicts = ((): readonly EmployeeActionVerdict[] => {
    switch (action.kind) {
      case 'command':
        return judgeCommand(action, scope)
      case 'read':
        return judgePaths(action.paths, 'read_file', scope)
      case 'write':
        return judgePaths(action.paths, 'write_file', scope)
      case 'delete':
        return judgePaths(action.paths, 'delete_file', scope)
      case 'fetch':
        return [judgeCall({ tool: 'web_fetch', args: { url: action.url } }, scope, [])]
      case 'search':
        return [
          judgeCall(
            {
              tool: 'web_search',
              args: {
                query: action.query,
                ...(action.domains?.length ? { domains: action.domains } : {})
              }
            },
            scope,
            []
          )
        ]
      case 'tool': {
        const mcpMeta = mcpMetaForEmployeeTool(action, scope)
        return [judgeCall({ tool: mcpMeta.qualifiedName, args: action.args, mcpMeta }, scope, [])]
      }
      case 'several':
        return action.actions.flatMap((part) => judgeEmployeeAction(part, scope))
      case 'unclear':
        return [{ answer: 'ask-as-is', label: action.label, detail: action.detail }]
    }
  })()
  // A request that names nothing says nothing for certain.
  return verdicts.length > 0 ? verdicts : [{ answer: 'ask-as-is', label: action.kind, detail: '' }]
}
