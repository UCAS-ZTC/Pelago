// One whole visit of the mover: alone with the old folders, it ends what an earlier visit left open,
// moves, checks the first start and confirms. A new pair that is not good is set aside at once.
import { carryClaudeTranscripts } from './data-move-claude-transcripts'
import { checkFirstStart, type FirstStartVerdict } from './data-move-first-start'
import { foldersSetAside, standingOfDataMove } from './data-move-decide'
import { lockOldFolders } from './data-move-lock'
import { journalRoot } from './data-move-plan'
import { DataMovePutOff, putOffForFile } from './data-move-put-off'
import { addToReport, readDataMoveReport, type DataMoveReport } from './data-move-report'
import { runDataMove, type DataMoveDeps } from './data-move-run'
import { confirmMove, continueSettingAside, setNewPairAside } from './data-move-switch'

export type DataMoveOutcome =
  | { kind: 'moved'; report: DataMoveReport }
  /** The old pair is in force as before. */
  | { kind: 'set-aside'; fault: string; folders: string[] }
  | { kind: 'nothing-to-do' }

export type DataMoveSessionDeps = DataMoveDeps & {
  openOneKey: () => Promise<'opened' | 'nothing-sealed' | 'does-not-open'>
  /** The owner has said yes to taking over a copy of Orca's data. */
  takeOrcaData?: boolean
  /** Where Claude keeps its transcripts. */
  claudeProjects?: readonly string[]
}

export async function visitDataMove(deps: DataMoveSessionDeps): Promise<DataMoveOutcome> {
  const { plan, disk } = deps
  const lock = lockOldFolders(plan)
  try {
    await continueSettingAside(plan, disk, await foldersSetAside(plan))
    const standing = await standingOfDataMove(plan)
    if (standing === 'done' || standing === 'nothing') {
      return { kind: 'nothing-to-do' }
    }
    if (standing === 'orca-only' && !deps.takeOrcaData) {
      return { kind: 'nothing-to-do' }
    }
    if (standing !== 'check') {
      // A key that does not open would be found only after the copy; asked first, it costs nothing.
      if ((await deps.openOneKey()) === 'does-not-open') {
        throw new DataMovePutOff('keys-do-not-open')
      }
      await runDataMove(deps)
    }
    await deps.reached?.('switched')
    return await settle(deps)
  } catch (error) {
    throw putOffFor(error)
  } finally {
    lock.release()
  }
}

/** Whatever happens, the window gets a reason, and a file is named when there is one. */
export function putOffFor(error: unknown): DataMovePutOff {
  if (error instanceof DataMovePutOff) {
    return error
  }
  const path = error instanceof Error && 'path' in error ? error.path : null
  return typeof path === 'string'
    ? putOffForFile(error, path)
    : new DataMovePutOff('failed', error instanceof Error ? error.message : String(error), {
        cause: error
      })
}

async function settle(deps: DataMoveSessionDeps): Promise<DataMoveOutcome> {
  const { plan, disk } = deps
  deps.control.progress({ step: 'check', files: 0, totalFiles: 0, bytes: 0, totalBytes: 0 })
  const verdict: FirstStartVerdict = await checkFirstStart(plan, deps.openOneKey)
  if (!verdict.good) {
    const folders = await setNewPairAside(plan, disk, deps.now())
    return { kind: 'set-aside', fault: `${verdict.fault} ${verdict.detail}`.trim(), folders }
  }
  // Before the confirmation, so an interruption here is made good by the next start.
  deps.control.progress({ step: 'finish', files: 0, totalFiles: 0, bytes: 0, totalBytes: 0 })
  const transcripts = await carryClaudeTranscripts(plan, deps.claudeProjects ?? [])
  await deps.reached?.('transcripts')
  await addToReport(journalRoot(plan).to, { transcripts })
  await confirmMove(plan)
  const report = await readDataMoveReport(journalRoot(plan).to)
  if (!report) {
    throw new DataMovePutOff('failed', 'the report of the move is missing')
  }
  return { kind: 'moved', report }
}
