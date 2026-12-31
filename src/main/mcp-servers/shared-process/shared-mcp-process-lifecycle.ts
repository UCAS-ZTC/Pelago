// Shared process error, outcome types, and process-tree termination helper for SharedMcpProcess.
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
import type { ServerResponse } from 'node:http'
import { createChildWords } from '../../pelago-direct/pelago-direct-mcp-child-words'
import { logChildStderr, type SharedMcpLaunch } from './child-stdio-mcp-transport'
import { ToolReasonError } from '../../bots/pelago-company-tools/pelago-tool-reason'
import {
  forceTerminateProcessTree,
  signalProcessTree
} from '@orca/process-host/process-tree-termination'

export const SHARED_MCP_START_TIMEOUT_MS = 120_000
export const SHARED_MCP_CALL_TIMEOUT_MS = 30 * 60_000
const SHARED_MCP_STOP_GRACE_MS = 2_000

/** The child couldn't be started, or didn't answer initialize. */
export class SharedMcpStartFailed extends Error {
  constructor(readonly reason: unknown) {
    super(reason instanceof Error ? reason.message : String(reason))
  }
}

/** How long a child that ended may take to hand over what it wrote. */
const LAST_WORDS_MS = 1_000

/** Logs what a child writes to its error output. The answer gives, for an error of its start, why it ended, in its own
 *  words where it said any; the error itself while it still runs. */
export function followChildEnd(
  name: string,
  child: ChildProcessWithoutNullStreams,
  { holdsKeys, hides = [] }: Pick<SharedMcpLaunch, 'holdsKeys' | 'hides'>,
  exited: Promise<void>
): (error: unknown) => Promise<unknown> {
  const said = createChildWords()
  logChildStderr(name, child, holdsKeys, said.note)
  return async (error) => {
    if (child.exitCode === null && child.signalCode === null) {
      return error
    }
    await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, LAST_WORDS_MS).unref())])
    const words = hides.reduce((text, value) => text?.replaceAll(value, '***') ?? null, said.reason())
    return new ToolReasonError(words ?? `${name}'s shared process exited`, 'does_not_start', words ?? undefined)
  }
}

export type SharedMcpHandleOutcome = 'served' | 'rejected' | 'retry'

/** Of a request that is over: whether its answer went out whole tells an answer from a call that was cut. */
export const outcomeOf = (res: ServerResponse, isStopped: boolean): SharedMcpHandleOutcome =>
  res.writableFinished && res.statusCode < 400 && !isStopped ? 'served' : 'rejected'

export function terminateSharedMcpChildTree(
  child: ChildProcessWithoutNullStreams | null,
  now: boolean
): void {
  if (!child) {
    return
  }
  void signalProcessTree(child, now ? 'SIGKILL' : 'SIGTERM')
  if (!now) {
    setTimeout(() => void forceTerminateProcessTree(child), SHARED_MCP_STOP_GRACE_MS).unref()
  }
}
