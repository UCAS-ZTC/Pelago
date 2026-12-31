// Tool, shell, and connector read-only policy decisions for bot look-around sessions.
import type { ConnectorActionArgs } from '../../shared/connector-action-contract'
import { isSensitiveWorkspaceSecretPath } from '../pelago-direct/pelago-direct-tool-registry'
import { lookAroundCommandRefusal } from './bot-look-around-policy'
import type { LookAroundShell } from './bot-look-around-shell-syntax'

/** Claude tools that only read, or only look up other tools. */
const READ_TOOLS: ReadonlySet<string> = new Set([
  'Read',
  'Grep',
  'Glob',
  'LS',
  'TodoWrite',
  'ToolSearch'
])

/** Claude's shell tools; PowerShell is Claude Code's shell on Windows. */
const SHELL_TOOLS: ReadonlyMap<string, LookAroundShell> = new Map([
  ['Bash', 'bash'],
  ['PowerShell', 'powershell']
])

export type LookAroundToolDecision = { decision: 'allow' } | { decision: 'deny'; reason: string }

/** The shells a Codex command may run in here: on Windows that is PowerShell, or Bash under WSL
 *  or Git Bash, so a command must pass both. */
export function codexCommandShells(
  platform: NodeJS.Platform = process.platform
): readonly LookAroundShell[] {
  return platform === 'win32' ? ['powershell', 'bash'] : ['bash']
}

/** The one answer to a shell command, for Claude's shell tools and Codex's approvals alike: it
 *  must be reads in every shell it may run in. */
export function lookAroundShellDecision(
  command: unknown,
  shells: readonly LookAroundShell[]
): LookAroundToolDecision {
  for (const shell of shells) {
    const refusal =
      typeof command === 'string'
        ? lookAroundCommandRefusal(command, shell)
        : 'Looking around can only read: the command is missing. Suggest this as a next step instead.'
    if (refusal !== null) {
      return { decision: 'deny', reason: refusal }
    }
  }
  return { decision: 'allow' }
}

/** Claude's PreToolUse answer: an explicit allow, so a read never waits on a prompt nobody sees;
 *  a refusal names what was refused, so the model doesn't retry variants of it. */
export function lookAroundToolDecision(toolName: string, input: unknown): LookAroundToolDecision {
  if (READ_TOOLS.has(toolName)) {
    if (typeof input === 'object' && input !== null) {
      const rec = input as Record<string, unknown>
      const pathVal =
        typeof rec.file_path === 'string'
          ? rec.file_path
          : typeof rec.path === 'string'
            ? rec.path
            : ''
      if (pathVal && isSensitiveWorkspaceSecretPath(pathVal)) {
        return {
          decision: 'deny',
          reason: `Looking around refuses to read sensitive credential file "${pathVal}".`
        }
      }
    }
    return { decision: 'allow' }
  }
  const shell = SHELL_TOOLS.get(toolName)
  if (shell && typeof input === 'object' && input !== null && 'command' in input) {
    return lookAroundShellDecision(input.command, [shell])
  }
  // MCP tools, writes, web fetches, subagents and anything new.
  return {
    decision: 'deny',
    reason: `Looking around can only read: the ${toolName} tool isn't allowed. Reads run through Read, Grep, Glob, Bash or PowerShell; suggest anything else as a next step instead.`
  }
}

/** A second guard for Claude: tools the CLI never offers this run. */
export const LOOK_AROUND_DISALLOWED_TOOLS = [
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
  'WebFetch',
  'WebSearch',
  'Task',
  'Agent'
] as const

/** connector.act from a look-around run: only reads, never joining a channel or downloading a file. */
export function lookAroundConnectorVerbAllowed(verb: string, args: ConnectorActionArgs): boolean {
  if (verb === 'check') {
    return args.join !== true
  }
  if (verb === 'read') {
    return args.download === undefined
  }
  return verb === 'find' || verb === 'capabilities' || verb === 'places'
}
