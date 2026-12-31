// Shared process error, outcome types, and process-tree termination helper for SharedMcpProcess.
import type { ChildProcessWithoutNullStreams } from 'node:child_process'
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

export type SharedMcpHandleOutcome = 'served' | 'rejected' | 'retry'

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
