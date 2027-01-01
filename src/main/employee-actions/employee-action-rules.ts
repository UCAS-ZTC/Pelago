// The one answer to what an employee on another engine wants to do. The rules are Pelago Direct's own: the same
// permission check and the same company rules are asked about the same action. Only what they say to a model
// that has file tools ("use read_file instead") is answered here, since another engine has none.
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { botCommandRewriteReason } from '../pelago-direct/pelago-direct-bot-command-rewrite'
import { inspectEmployeeToolCommandFiles } from '../pelago-direct/pelago-direct-engine-commands'
import { classifyExecutionGovernanceGate, type ExecutionGovernanceDecision } from '../pelago-direct/pelago-direct-governance-policy'
import type { PelagoDirectMcpToolMeta } from '../pelago-direct/pelago-direct-mcp-schema'
import { hasSensitiveCommandScriptContent, isWritableShellWorkingDir, ordinaryWorkScriptPinsForCommand, type OrdinaryWorkScriptPin, type OrdinaryWorkShellAssessment } from '../pelago-direct/pelago-direct-ordinary-work'
import { isRewritableOwnCliRead, OWN_CLI_READ_REWRITE_REASON, ownCliJsonRedirectToNewFile } from '../pelago-direct/pelago-direct-own-cli-read'
import { countingReason } from '../pelago-direct/pelago-direct-count-command'
import { ownFileMove } from '../pelago-direct/pelago-direct-own-file-moves'
import { isPureCalculation, nodeSumRedirectReason } from '../pelago-direct/pelago-direct-pure-calculation'
import { readOnlyPythonCommandOpens } from '../pelago-direct/pelago-direct-python-fs-check'
import { handBackWords } from '../pelago-direct/pelago-direct-hand-back-words'
import { pageServerVerdict } from '../pelago-direct/pelago-direct-page-server-verdict'
import { type DirectReadScope, pathMatchesAllowedFile } from '../pelago-direct/pelago-direct-plain-read'
import { publicWebShellRedirectReason } from '../pelago-direct/pelago-direct-public-web-shell'
import { classifyPelagoBrowserCliWebGate } from '../pelago-direct/pelago-cli-browser-web-gate'
import type { PelagoDirectPermissionMode } from '../pelago-direct/pelago-direct-tool-definitions'
import { classifyDirectToolPolicy } from '../pelago-direct/pelago-direct-tool-policy'
import type { EmployeeAction } from './employee-action'
import { verdictsForExternalToolCheck, type ExternalEmployeeVerdict } from './employee-action-external-writes'
import { ownDeletesOf } from './employee-own-deletes'
import { mcpMetaForEmployeeTool } from './employee-action-mcp-meta'
import { resolveOwnShellFileWrite } from './employee-shell-file-write'
import { canPreflightReadOnlyGitContent } from './employee-git-readonly-preflight'
import { filteredOwnViewOpens, hostGovernedCommand, pathInFolders, shellLook, showsFilesOfGit } from './employee-shell-looks'
import { otherEmployeeFolderShellLookRefusal } from './employee-other-bot-shell-look'

export type EmployeeActionScope = DirectReadScope & {
  botId?: string
  sessionId?: string
  turnId?: string
  governancePolicy: PelagoGovernancePolicy
  permissionMode: PelagoDirectPermissionMode
  /** A step of a workflow in a separate copy of the project, which Pelago Direct treats as a worker's. */
  isIsolatedStep: boolean
  isIsolatedGitWorktree?: boolean
  isAutomationTrial?: boolean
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
      scriptPins?: readonly OrdinaryWorkScriptPin[]
    }
  | { answer: 'refuse'; reason: string }
  | { answer: 'ask'; call: EmployeeToolCall }
  /** The company's rules leave it to the chat's own permission setting. */
  | { answer: 'ask-in-chat'; call?: EmployeeToolCall }
  /** Outside workspace + shared folders: evaluated uniformly by external read/write/delete rules. */
  | ExternalEmployeeVerdict
  /** Read-only `git diff`/`show`/`log` whose touched files must be preflight-checked without a shell. */
  | { answer: 'git-content-check'; command: string; cwd?: string; purpose?: string }
  /** Nothing the rules can judge; the owner sees the request as it came. */
  | { answer: 'ask-as-is'; label: string; detail: string; command?: string; purpose?: string; isTool?: boolean }

function judgeCall(
  call: EmployeeToolCall,
  scope: EmployeeActionScope,
  opens: readonly string[]
): EmployeeActionVerdict {
  const ordinaryWorkCache = new Map<string, OrdinaryWorkShellAssessment>()
  const gate: ExecutionGovernanceDecision = classifyExecutionGovernanceGate({
    ...scope,
    actorBotId: scope.botId,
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
    isAutomationTrial: scope.isAutomationTrial,
    ordinaryWorkCache,
    ...(call.mcpMeta ? { mcpMeta: call.mcpMeta } : {})
  })
  if (gate.mode === 'deny') { return { answer: 'refuse', reason: gate.reason } }
  if (gate.mode === 'governance_proposal') { return { answer: 'ask', call } }
  const policy = classifyDirectToolPolicy(call.tool, call.args, {
    ...scope,
    interactionMode: 'default', readOnlyMode: null, alwaysAllowed: new Set(),
    isBotSession: !scope.isIsolatedStep, isStructuredWorkerSession: scope.isIsolatedStep,
    hasSessionFileWrites: true, actsForOwner: true, onOtherEngine: true, ordinaryWorkCache,
    ...(call.mcpMeta ? { mcpToolMeta: new Map([[call.tool, call.mcpMeta]]) } : {})
  })
  if (policy.decision !== 'allow') { return { answer: 'ask-in-chat', call } }
  const scriptPins =
    call.tool === 'run_shell' && typeof call.args.command === 'string'
      ? ordinaryWorkScriptPinsForCommand(call.args.command, {
          ...scope, cwd: typeof call.args.cwd === 'string' ? call.args.cwd : undefined,
          isCompanyEmployee: !scope.isIsolatedStep, isStructuredWorkerSession: scope.isIsolatedStep,
          ordinaryWorkCache
        })
      : []
  const mergedOpens = scriptPins.length > 0 ? [...new Set([...opens, ...scriptPins.map((pin) => pin.absPath)])] : opens
  return { answer: 'pass', opens: mergedOpens, call, ...(scriptPins.length > 0 ? { scriptPins } : {}) }
}

/** One action comes to one answer, except when it names several files. */
function judgeCommand(
  action: Extract<EmployeeAction, { kind: 'command' }>,
  scope: EmployeeActionScope,
  allowShellFileWrite = true
): readonly EmployeeActionVerdict[] {
  const command = action.command.trim()
  const purposeField = action.purpose ? { purpose: action.purpose } : {}
  const asItIs = { answer: 'ask-as-is', label: command, detail: command, command, ...purposeField } as const
  const server = scope.governancePolicy === 'balanced' ? pageServerVerdict(command, action.cwd, scope) : null
  if (server?.kind === 'write-again') {
    return [{ answer: 'refuse', reason: handBackWords({ action: 'exec.shell', command, cwd: action.cwd, argsPreview: command }, scope) }]
  }
  const shellWrite = allowShellFileWrite ? resolveOwnShellFileWrite(command, action.cwd, scope) : null
  if (shellWrite && (!shellWrite.restCommand || !hasSensitiveCommandScriptContent(command, scope, action.cwd))) {
    const writeVerdicts = judgePaths([shellWrite.path], 'write_file', scope)
    if (!shellWrite.restCommand) { return writeVerdicts }
    const writtenName = shellWrite.path.replaceAll('\\', '/').split('/').at(-1) ?? ''
    const restScope = writtenName ? { ...scope, extraShadowNames: [...(scope.extraShadowNames ?? []), writtenName] } : scope
    return [...writeVerdicts, ...judgeCommand({ kind: 'command', command: shellWrite.restCommand, cwd: action.cwd }, restScope, false)]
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
  if (showsFiles && canPreflightReadOnlyGitContent(command, action.cwd, scope)) {
    return [{ answer: 'git-content-check', command, ...(action.cwd ? { cwd: action.cwd } : {}), ...purposeField }]
  }
  const look = showsFiles ? null : shellLook(command, action.cwd, scope)
  const filteredView = look ? null : filteredOwnViewOpens(command, scope)
  if (look || filteredView) {
    return [{ answer: 'pass', opens: look ?? filteredView ?? [] }]
  }
  const webRead = publicWebShellRedirectReason(command, scope, true)
  if (webRead) { return [{ answer: 'refuse', reason: webRead }] }
  const browserCli = classifyPelagoBrowserCliWebGate(command, { ...scope, actsForOwner: true, onOtherEngine: true })
  if (browserCli?.kind === 'deny') { return [{ answer: 'refuse', reason: browserCli.reason }] }
  const otherBotRefusal = otherEmployeeFolderShellLookRefusal(command, action.cwd, scope)
  if (otherBotRefusal !== null) {
    return [{ answer: 'refuse', reason: otherBotRefusal }]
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
    return toolCheck.askExternal
      ? verdictsForExternalToolCheck(toolCheck, command)
      : [{ answer: 'refuse', reason: toolCheck.reason }]
  }
  const jsonRedirect = ownCliJsonRedirectToNewFile(command, action.cwd, scope)
  if (jsonRedirect) {
    const call = { tool: 'run_shell', args: { command, ...(action.cwd ? { cwd: action.cwd } : {}) } }
    return [{ answer: 'pass', opens: jsonRedirect.opens, writes: [jsonRedirect.writePath], call }]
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
    scope.governancePolicy === 'approval'
      ? null
      : botCommandRewriteReason(command, scope, { onOtherEngine: true })
  if (rewrite) {
    return [{ answer: 'refuse', reason: rewrite }]
  }
  const hint = nodeSumRedirectReason(command) ?? countingReason(command, true)
  if (hint) {
    return [{ answer: 'refuse', reason: hint }]
  }
  const deleted = ownDeletesOf(command, action.cwd, scope)
  if (deleted) {
    const looksToo: EmployeeActionVerdict[] = deleted.opens.length > 0 ? [{ answer: 'pass', opens: deleted.opens }] : []
    if (deleted.files.length > 0) {
      return [...judgePaths(deleted.files, 'delete_file', scope), ...looksToo]
    }
    const folder = pathInFolders(action.cwd ?? '.', scope.launchDirectory ?? '', [scope.launchDirectory ?? ''])
    return folder ? [{ answer: 'pass', opens: [folder] }, ...looksToo] : [asItIs]
  }
  const isElsewhere =
    action.cwd !== undefined && (server === null || server.kind === 'ask') && !isWritableShellWorkingDir(action.cwd, scope)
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
          { tool: 'run_shell', args: { command, ...(action.cwd ? { cwd: action.cwd } : {}), ...purposeField } },
          scope,
          action.cwd ? [action.cwd] : []
        )
      ]
}

function writableFolders(scope: EmployeeActionScope): string[] {
  return [scope.launchDirectory ?? '', ...(scope.writableAllowedDirs ?? [])]
}

function judgePaths(
  paths: readonly string[],
  tool: 'read_file' | 'write_file' | 'delete_file',
  scope: EmployeeActionScope,
  emptiesFile?: boolean
): readonly EmployeeActionVerdict[] {
  const folders =
    tool === 'read_file'
      ? [...writableFolders(scope), ...(scope.readonlyAllowedDirs ?? [])]
      : writableFolders(scope)
  const access = tool === 'read_file' ? 'read' : tool === 'delete_file' ? 'delete' : 'write'
  return paths.map((path) =>
    pathInFolders(path, scope.launchDirectory ?? '', folders) === null &&
    (tool !== 'read_file' || pathMatchesAllowedFile(path, scope) === null)
      ? { answer: 'ask-external', access, paths: [path], ...(emptiesFile ? { emptiesFile: true } : {}) }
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
        return judgePaths(action.paths, 'write_file', scope, action.emptiesFile)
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
        // A tool of the engine's own that nobody gave the employee; not a command told in two ways.
        return [{ answer: 'ask-as-is', label: action.label, detail: action.detail, isTool: !/"(?:command\w*|cmd|script)"\s*:/i.test(action.detail) }]
    }
  })()
  // A request that names nothing says nothing for certain.
  return verdicts.length > 0 ? verdicts : [{ answer: 'ask-as-is', label: action.kind, detail: '' }]
}
