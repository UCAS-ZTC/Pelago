// Looks at whole folders in tests: byte for byte for the old pair, by content for the new one.
import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs'
import { join, relative } from 'node:path'
import Database from '../sqlite/sync-database'

const sha = (content: Buffer | string): string => createHash('sha256').update(content).digest('hex')

function walk(folder: string, visit: (path: string, name: string) => void): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name)
    visit(path, entry.name)
    if (entry.isDirectory()) {
      walk(path, visit)
    }
  }
}

/** Every name with kind, size, time and content. The lock file is the only thing that may change. */
export function exactTree(folders: readonly (string | null)[]): Record<string, string> {
  const tree: Record<string, string> = {}
  for (const folder of folders) {
    if (!folder) {
      continue
    }
    walk(folder, (path, name) => {
      if (name.startsWith('orcad.lock')) {
        return
      }
      const stats = lstatSync(path, { bigint: true })
      tree[path] = stats.isDirectory()
        ? 'folder'
        : stats.isSymbolicLink()
          ? `link ${readlinkSync(path)}`
          : `${stats.size} ${stats.mtimeNs} ${stats.mode} ${sha(readFileSync(path))}`
    })
  }
  return tree
}

/** Rows that say when or in which file something was made differ between two runs. */
const RUN_COLUMNS = new Set(['updated_at', 'revision'])

export function databaseText(path: string): string {
  const db = new Database(path, { readonly: true })
  try {
    return db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      )
      .all()
      .map(({ name }) => {
        const rows = db.prepare(`SELECT * FROM "${String(name)}"`).all()
        return `${String(name)}\n${rows
          .map((row) =>
            JSON.stringify(Object.entries(row).filter(([column]) => !RUN_COLUMNS.has(column)))
          )
          .filter((row) => !row.includes('journal.legacy-source-copy'))
          .sort()
          .join('\n')}`
      })
      .join('\n')
  } finally {
    db.close()
  }
}

/** The new pair by what it holds, without the records of the run itself. */
export function movedTree(folders: readonly (string | null)[]): Record<string, string> {
  const tree: Record<string, string> = {}
  for (const [index, folder] of folders.entries()) {
    if (!folder) {
      continue
    }
    walk(folder, (path, name) => {
      const at = `${index}:${relative(folder, path).replaceAll('\\', '/')}`
      if (at.includes(':data-move') || name === 'pelago-home.json') {
        return
      }
      const stats = lstatSync(path)
      if (stats.isDirectory()) {
        tree[at] = 'folder'
      } else if (stats.isSymbolicLink()) {
        tree[at] = `link ${readlinkSync(path)}`
      } else {
        const content = readFileSync(path)
        tree[at] =
          content.subarray(0, 15).toString('latin1') === 'SQLite format 3' &&
          !at.includes('/own.db')
            ? databaseText(path)
            : sha(content)
      }
    })
  }
  return tree
}
