// The way back to an earlier version, which knows only the old folders. The newest data is copied there
// by the same program; what the old folders held so far keeps another name. Nothing is deleted.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  PELAGO_BEFORE_SUFFIX,
  type PelagoDataParents
} from '../../shared/app-lifecycle/pelago-data-places'
import { renameFileWithWindowsRetry } from '../../shared/file-write/windows-retry-file-operations'
import { carryClaudeTranscripts } from './data-move-claude-transcripts'
import { checkFirstStart } from './data-move-first-start'
import { lockOldFolders } from './data-move-lock'
import {
  DATA_MOVE_RECORD_FOLDER,
  dataMovePlanFor,
  journalRoot,
  type DataMovePlan
} from './data-move-plan'
import { DataMovePutOff } from './data-move-put-off'
import type { DataMoveReport } from './data-move-report'
import { prepareCopy } from './data-move-run'
import { putOffFor, type DataMoveSessionDeps } from './data-move-session'

const REQUEST = 'back-requested.json'
const RENAMES = 'back.json'

type Renames = { renames: { from: string; to: string }[] }

/** In the data folder in force, where the next start looks. */
const recordIn = (dataFolder: string, name: string): string =>
  join(dataFolder, DATA_MOVE_RECORD_FOLDER, name)

/** The owner has asked in Settings; the work needs a start in which nothing else runs. */
export function requestWayBack(dataFolder: string): void {
  const path = recordIn(dataFolder, REQUEST)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, '{}\n', { mode: 0o600, flush: true })
}

export const isWayBackRequested = (dataFolder: string): boolean =>
  existsSync(recordIn(dataFolder, REQUEST))

export const forgetWayBack = (dataFolder: string): void =>
  rmSync(recordIn(dataFolder, REQUEST), { force: true })

export type WayBackOutcome = {
  report: DataMoveReport
  /** Names of the folders that were put aside. */
  keptFolders: string[]
}

/** `plan` has the direction `old`. Afterwards the old folders are in force and hold the newest data. */
export async function visitWayBack(deps: DataMoveSessionDeps): Promise<WayBackOutcome> {
  const { plan } = deps
  const locks = [lockOldFolders(plan)]
  const release = (): void => locks.splice(0).forEach((lock) => lock.release())
  try {
    // An earlier version that runs at this moment would write into the folder that is put aside.
    locks.push(lockOldFolders(oldPairOf(plan)))
    const report = await prepareCopy(deps)
    const verdict = await checkFirstStart(plan, deps.openOneKey, 'stage')
    if (!verdict.good) {
      throw new DataMovePutOff('failed', `${verdict.fault} ${verdict.detail}`.trim())
    }
    await carryClaudeTranscripts(plan, deps.claudeProjects ?? [])
    // The lock files go with the folders, and nobody may find them held under another name.
    release()
    const record = await planRenames(plan, deps.now())
    await deps.reached?.('back-planned')
    finishRenames(record)
    return { report, keptFolders: record.renames.filter(isPuttingAside).map(({ to }) => to) }
  } catch (error) {
    throw putOffFor(error)
  } finally {
    release()
  }
}

/** The same folders the other way round, for the lock of the folders that are replaced. */
const oldPairOf = (plan: DataMovePlan): DataMovePlan => ({
  ...plan,
  roots: plan.roots.map((root) => ({ ...root, from: root.to }))
})

const isPuttingAside = ({ to }: { to: string }): boolean => to.includes(PELAGO_BEFORE_SUFFIX)

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    () => false
  )

/**
 * First the old folders get out of the way, then the copy takes their names, and last the new pair goes
 * aside. Its data folder is the very last one: until then it is in force and holds this list.
 */
async function planRenames(plan: DataMovePlan, now: Date): Promise<Renames> {
  const day = now.toISOString().replace(/[:.]/g, '-').toLowerCase()
  const aside = (folder: string) => ({ from: folder, to: `${folder}${PELAGO_BEFORE_SUFFIX}${day}` })
  const old: Renames['renames'] = []
  for (const root of plan.roots) {
    // The owner may have thrown the old folder away. What is not there must not be looked for later.
    if (await exists(root.to)) {
      old.push(aside(root.to))
    }
  }
  const record: Renames = {
    renames: [
      ...old,
      ...plan.roots.map((root) => ({ from: root.stage, to: root.to })),
      ...plan.roots.map((root) => aside(root.from))
    ]
  }
  const path = recordIn(journalRoot(plan).from, RENAMES)
  writeFileSync(`${path}.new`, `${JSON.stringify(record)}\n`, { mode: 0o600, flush: true })
  renameSync(`${path}.new`, path)
  return record
}

/** A name that exists already is a step that is done. */
function finishRenames({ renames }: Renames): void {
  for (const { from, to } of renames) {
    if (existsSync(from) && !existsSync(to)) {
      renameFileWithWindowsRetry(from, to)
    }
  }
}

/**
 * Ends a way back that stopped between its renames. Must run before anything asks which pair is in
 * force: in between, the new pair looks as if half of it were lost.
 */
export function finishInterruptedWayBack(parents: PelagoDataParents): boolean {
  const plan = dataMovePlanFor(parents, 'old')
  let text: string
  try {
    text = readFileSync(recordIn(journalRoot(plan).from, RENAMES), 'utf8')
  } catch {
    return false
  }
  finishRenames(JSON.parse(text) as Renames)
  return true
}
