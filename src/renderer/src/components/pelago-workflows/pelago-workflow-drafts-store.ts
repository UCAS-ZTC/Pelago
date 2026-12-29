// Workflows waiting for the owner, one list per host shared by the rail badge, Home and the workflow page.
import { useCallback, useMemo, useSyncExternalStore } from 'react'
import {
  isLegacyPipelinesRpcError,
  type PelagoPipelinesRpcTarget
} from '@/components/pelago-pipelines/pelago-pipelines-client'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoWorkflowDraft } from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { listWorkflowDrafts } from './pelago-workflow-drafts-client'

export type WorkflowDraftsState = {
  /** `unsupported`: an older host that knows no drafts; employees then answer in the chat only. */
  status: 'loading' | 'ready' | 'unsupported' | 'error'
  drafts: readonly PelagoWorkflowDraft[]
}

type Entry = {
  state: WorkflowDraftsState
  listeners: Set<() => void>
  target: PelagoPipelinesRpcTarget
  seq: number
  stop: () => void
}

const LOADING: WorkflowDraftsState = { status: 'loading', drafts: [] }
const OFF: WorkflowDraftsState = { status: 'ready', drafts: [] }
const entries = new Map<ExecutionHostId, Entry>()

async function load(hostId: ExecutionHostId): Promise<void> {
  const entry = entries.get(hostId)
  if (!entry) {
    return
  }
  const seq = (entry.seq += 1)
  let next: WorkflowDraftsState
  try {
    const { drafts } = await listWorkflowDrafts(entry.target)
    next = { status: 'ready', drafts: Array.isArray(drafts) ? drafts : [] }
  } catch (error) {
    next = isLegacyPipelinesRpcError(error)
      ? { status: 'unsupported', drafts: [] }
      : { status: 'error', drafts: entry.state.drafts }
  }
  if (entry.seq !== seq || entries.get(hostId) !== entry) {
    return
  }
  entry.state = next
  for (const listener of entry.listeners) {
    listener()
  }
}

function subscribeTo(
  hostId: ExecutionHostId,
  target: PelagoPipelinesRpcTarget,
  listener: () => void
): () => void {
  const existing = entries.get(hostId)
  const entry: Entry = existing ?? {
    state: LOADING,
    listeners: new Set(),
    target,
    seq: 0,
    stop: () => {}
  }
  entry.listeners.add(listener)
  if (!existing) {
    entries.set(hostId, entry)
    entry.stop = onBotsChanged(() => void load(hostId), hostId, { kinds: ['pipelines'] })
    void load(hostId)
  }
  return () => {
    entry.listeners.delete(listener)
    if (entry.listeners.size === 0 && entries.get(hostId) === entry) {
      entries.delete(hostId)
      entry.stop()
    }
  }
}

/** Reads the list again, after an answer given here or on the reader's wish. */
export function refreshWorkflowDrafts(hostId: ExecutionHostId): Promise<void> {
  return load(hostId)
}

export function useWorkflowDrafts({
  hostId,
  target: givenTarget,
  enabled = true
}: {
  hostId: ExecutionHostId
  target?: PelagoPipelinesRpcTarget
  enabled?: boolean
}): WorkflowDraftsState {
  const on = enabled && givenTarget !== undefined
  const envId = givenTarget?.kind === 'environment' ? givenTarget.environmentId : null
  const target = useMemo<PelagoPipelinesRpcTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const subscribe = useCallback(
    (listener: () => void) => (on ? subscribeTo(hostId, target, listener) : () => {}),
    [hostId, on, target]
  )
  const read = useCallback(() => (on ? (entries.get(hostId)?.state ?? LOADING) : OFF), [hostId, on])
  return useSyncExternalStore(subscribe, read, read)
}
