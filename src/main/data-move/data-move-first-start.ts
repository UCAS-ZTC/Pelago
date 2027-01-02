// Before anything is written into the new pair: is it what the report says? Only then it is confirmed.
import { readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import Database from '../sqlite/sync-database'
import { companyDatabaseFor } from './data-move-database-table'
import { rowsPerTable, type MovedDatabase } from './data-move-databases'
import type { DataMovePlan } from './data-move-plan'
import { readDataMoveReport } from './data-move-report'

export type FirstStartFault =
  | 'no-report'
  | 'employee-missing'
  | 'database-missing'
  | 'database-differs'
  | 'key-does-not-open'

export type FirstStartVerdict =
  | { good: true }
  | { good: false; fault: FirstStartFault; detail: string }

/** Looks at the folders in force, or at the finished copy before it gets their names. */
export async function checkFirstStart(
  plan: DataMovePlan,
  openOneKey: () => Promise<'opened' | 'nothing-sealed' | 'does-not-open'>,
  at: 'to' | 'stage' = 'to'
): Promise<FirstStartVerdict> {
  const folders = plan.roots.map((root) => root[at])
  const report = await readDataMoveReport(folders.at(-1)!)
  if (!report) {
    return { good: false, fault: 'no-report', detail: '' }
  }
  // A start in the background or a command can have worked in the new pair before this check. Then the
  // numbers of the report are history, and only what cannot be opened is a fault.
  const isUntouched = (
    await Promise.all(report.databases.map((moved) => isAsFinished(folders, moved)))
  ).every(Boolean)
  const present = new Set(await readdir(join(folders[0], 'bots')).catch(() => []))
  const missing = report.employees.find((employee) => !present.has(employee))
  if (missing !== undefined && (isUntouched || present.size === 0)) {
    return { good: false, fault: 'employee-missing', detail: missing }
  }
  for (const moved of report.databases) {
    const path = join(folders[moved.root], moved.path)
    if (!(await stat(path).catch(() => null))?.isFile()) {
      return { good: false, fault: 'database-missing', detail: moved.path }
    }
    // A damaged one is the owner's old trouble, not a fault of the move.
    if (!moved.damaged && companyDatabaseFor(basename(path))) {
      const fault = faultIn(path, moved.rows, isUntouched)
      if (fault) {
        return { good: false, fault: 'database-differs', detail: `${moved.path}: ${fault}` }
      }
    }
  }
  return (await openOneKey()) === 'does-not-open'
    ? { good: false, fault: 'key-does-not-open', detail: '' }
    : { good: true }
}

async function isAsFinished(folders: readonly string[], moved: MovedDatabase): Promise<boolean> {
  const path = join(folders[moved.root], moved.path)
  const [file, unsaved] = await Promise.all([
    stat(path).catch(() => null),
    stat(`${path}-wal`).catch(() => null)
  ])
  // A missing file is a fault of its own, not a sign of work.
  return file === null || (Math.floor(file.mtimeMs) === moved.finishedMs && !unsaved?.size)
}

/** Read only: a start that fails must leave the new pair as the move made it. */
function faultIn(path: string, rows: Record<string, number>, isUntouched: boolean): string | null {
  if (Object.keys(rows).length === 0) {
    return null
  }
  let db: Database.Database | null = null
  try {
    db = new Database(path, { readonly: true, fileMustExist: true })
    if (!isUntouched) {
      const verdict = String(db.pragma('quick_check(1)', { simple: true }))
      return verdict === 'ok' ? null : verdict
    }
    const now = rowsPerTable(db)
    return (
      Object.keys(rows).find(
        (table) => !table.startsWith('profile_state_document_parts') && now[table] !== rows[table]
      ) ?? null
    )
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  } finally {
    db?.close()
  }
}
