// Windows ends no child with its parent: an engine that exits by itself leaves each command server that doesn't stop
// once its input closes, and taskkill finds no tree under a process that is gone. So what hung below the engine before
// its close, and is still the same process after, is ended here. A program a finished command left running has no living
// parent there: it isn't among them and goes on.
import {
  childrenByParent,
  descendants
} from '../codex/app-server/shared-servers/codex-shared-host-process-reading'
import {
  readWindowsProcessIdentityTableFresh,
  type WindowsProcessIdentityRow
} from '../windows/windows-process-table'

const LEFT_CHILD_GRACE_MS = 500

export type WindowsLeftChildren = { end: () => Promise<void> }

export type WindowsLeftChildrenDeps = {
  readTable?: () => Promise<WindowsProcessIdentityRow[]>
  kill?: (pid: number) => void
  graceMs?: number
}

export async function captureWindowsChildren(
  rootPid: number,
  {
    readTable = readWindowsProcessIdentityTableFresh,
    kill = (pid) => void process.kill(pid, 'SIGKILL'),
    graceMs = LEFT_CHILD_GRACE_MS
  }: WindowsLeftChildrenDeps = {}
): Promise<WindowsLeftChildren> {
  const readRows = (): Promise<WindowsProcessIdentityRow[]> =>
    readTable().catch((): WindowsProcessIdentityRow[] => [])
  const before = await readRows()
  const born = new Map(before.map((row) => [row.pid, row.creationTimeMs] as const))
  const below = descendants(
    childrenByParent(before.map((row) => [row.pid, row.ppid] as const)),
    rootPid,
    // A child older than its "parent" belongs to an earlier process with that pid; without start times none can be told.
    (child, parent) => (born.get(child) ?? 0) >= (born.get(parent) ?? Infinity)
  )
  const left = async (): Promise<number[]> => {
    const now = new Map((await readRows()).map((row) => [row.pid, row.creationTimeMs] as const))
    return below.filter((pid) => now.get(pid) !== undefined && now.get(pid) === born.get(pid))
  }
  return {
    end: async () => {
      if (below.length === 0 || (await left()).length === 0) {
        return
      }
      await new Promise((resolve) => setTimeout(resolve, graceMs))
      for (const pid of await left()) {
        try {
          kill(pid)
        } catch {
          // It ended meanwhile.
        }
      }
    }
  }
}
