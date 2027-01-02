// Terminals survive an update of Pelago: a program of their own keeps them, started from another folder
// and working in the old data folder. Before the move it has to end.
import { daemonRuntimeDirFor } from '../daemon/endpoint/publication/daemon-runtime-dir'
import { listLiveDaemonProtocols } from '../daemon/launch/daemon-generation-liveness'
import { getAliveDaemonSessionCount } from '../daemon/launch/daemon-launch-paths'
import { getDaemonSocketPath, getDaemonTokenPath } from '../daemon/launch/daemon-spawner'
import {
  PREVIOUS_DAEMON_PROTOCOL_VERSIONS,
  PROTOCOL_VERSION
} from '../daemon/protocol/daemon-protocol-version'

/** `idle`: the program runs, but nobody has a terminal open. It can end without a question. */
export type OldTerminals = 'none' | 'idle' | 'open'

const ANSWER_WITHIN_MS = 5000

export async function terminalsOfOldFolder(dataFolder: string): Promise<OldTerminals> {
  const folder = daemonRuntimeDirFor(dataFolder)
  const live = await listLiveDaemonProtocols(folder, [
    PROTOCOL_VERSION,
    ...PREVIOUS_DAEMON_PROTOCOL_VERSIONS
  ])
  if (live === null) {
    return 'open'
  }
  const counts = await Promise.all(
    live.map((version) =>
      getAliveDaemonSessionCount(
        getDaemonSocketPath(folder, version),
        getDaemonTokenPath(folder, version),
        Date.now() + ANSWER_WITHIN_MS,
        version
      )
    )
  )
  if (counts.length === 0) {
    return 'none'
  }
  // One that does not answer may hold somebody's work.
  return counts.every((count) => count === 0) ? 'idle' : 'open'
}
