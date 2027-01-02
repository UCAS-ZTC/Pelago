// Before anything is written into the new pair: is it what the report says? Only then it is confirmed.
import { readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import Database from '../sqlite/sync-database'
import { companyDatabaseFor } from './data-move-database-table'
import { rowsPerTable } from './data-move-databases'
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

export async function checkFirstStart(
  plan: DataMovePlan,
  openOneKey: () => Promise<'opened' | 'nothing-sealed' | 'does-not-open'>
): Promise<FirstStartVerdict> {
  const report = await readDataMoveReport(plan.roots.at(-1)!.to)
  if (!report) {
    return { good: false, fault: 'no-report', detail: '' }
  }
  const home = plan.roots[0].to
  const present = new Set(await readdir(join(home, 'bots')).catch(() => []))
  for (const employee of report.employees) {
    if (!present.has(employee)) {
      return { good: false, fault: 'employee-missing', detail: employee }
    }
  }
  for (const moved of report.databases) {
    const path = join(plan.roots[moved.root].to, moved.path)
    if (!(await stat(path).catch(() => null))?.isFile()) {
      return { good: false, fault: 'database-missing', detail: moved.path }
    }
    // A damaged one is the owner's old trouble, not a fault of the move.
    if (!moved.damaged && companyDatabaseFor(basename(path))) {
      const fault = differs(path, moved.rows)
      if (fault) {
        return { good: false, fault: 'database-differs', detail: `${moved.path}: ${fault}` }
      }
    }
  }
  return (await openOneKey()) === 'does-not-open'
    ? { good: false, fault: 'key-does-not-open', detail: '' }
    : { good: true }
}

/** Read only: a start that fails must leave the new pair as the move made it. */
function differs(path: string, rows: Record<string, number>): string | null {
  if (Object.keys(rows).length === 0) {
    return null
  }
  let db: Database.Database | null = null
  try {
    db = new Database(path, { readonly: true, fileMustExist: true })
    const now = rowsPerTable(db)
    const other = Object.keys(rows).find(
      (table) => !table.startsWith('profile_state_document_parts') && now[table] !== rows[table]
    )
    return other ?? null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  } finally {
    db?.close()
  }
}
