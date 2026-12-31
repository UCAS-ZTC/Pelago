// Read-only `look-around` tool policy classifier for Pelago Direct.
import {
  codexCommandShells,
  LOOK_AROUND_REFUSAL,
  lookAroundCommandRefusal,
  runsOnlyOwnCliOrGh
} from '../bots/bot-look-around-policy'
import { isOwnSessionOverflowFilePathSync } from './pelago-direct-overflow-check'
import { type DirectReadScope, isProtectedDirectRead } from './pelago-direct-plain-read'
import { isStrictReadOnlyShellCommand } from './pelago-direct-readonly-shell'
import type { DirectToolPolicyVerdict } from './pelago-direct-tool-policy'

function readStr(args: Record<string, unknown>, key: string): string {
  const v = args[key]
  return typeof v === 'string' ? v.trim() : ''
}

export function classifyLookAroundDirectToolPolicy(
  toolName: string,
  args: Record<string, unknown>,
  strictReadOnlyTools: ReadonlySet<string>,
  ctx: DirectReadScope & {
    sessionId?: string
    overflowBaseDir?: string
    platform?: NodeJS.Platform
  }
): DirectToolPolicyVerdict {
  if (strictReadOnlyTools.has(toolName)) {
    const readPath = toolName === 'read_file' ? readStr(args, 'path') : ''
    if (
      readPath &&
      !(toolName === 'read_file' && isOwnSessionOverflowFilePathSync(ctx.sessionId, readPath, ctx.overflowBaseDir)) &&
      isProtectedDirectRead(readPath, ctx)
    ) {
      return {
        decision: 'deny',
        reason: `Refusing to read sensitive credential file "${readPath}" in look-around mode.`
      }
    }
    return { decision: 'allow' }
  }
  if (toolName === 'run_shell') {
    const cmd = readStr(args, 'command')
    if (!cmd) {
      return { decision: 'deny', reason: 'Shell command cannot be empty.' }
    }
    // Git stays with the stricter rules; the CLI and gh are held to the look's own allow-list below.
    if (
      !isStrictReadOnlyShellCommand(cmd, { actsForOwner: ctx.actsForOwner !== false }) &&
      !(ctx.actsForOwner !== false && runsOnlyOwnCliOrGh(cmd))
    ) {
      return {
        decision: 'deny',
        reason: `${LOOK_AROUND_REFUSAL} (command is not an allowed read-only shell command)`
      }
    }
    for (const shell of codexCommandShells(ctx.platform)) {
      const refusal = lookAroundCommandRefusal(cmd, shell)
      if (refusal !== null) {
        return { decision: 'deny', reason: `${LOOK_AROUND_REFUSAL} (${refusal})` }
      }
    }
    return { decision: 'allow' }
  }
  return { decision: 'deny', reason: LOOK_AROUND_REFUSAL }
}
