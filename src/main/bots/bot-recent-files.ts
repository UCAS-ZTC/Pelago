// The newest files an employee made, for the Files tab of their profile: those in their own folder, and those
// they put into a folder shared with their department or the whole company.
import { lstat } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import type { BotGroupSharedFileEntry } from '../../shared/bots/bot-group'
import type { PelagoExecFileAfterSnapshot } from '../../shared/ztc-bots/pelago-governance-contract'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { canonicalPathKey, scanConfinedDirectoryFiles } from './bot-group-file-scan-core'
import { resolveBotGroupFolderPath } from './bot-group-files'
import { pelagoDepartmentDeliverablesDir } from './pelago-shared-deliverables'

const DEFAULT_RECENT_FILES = 12
/** File changes looked through for shared files; one file is often changed several times. */
const CHANGES_READ = 100

/** What Pelago itself keeps in an employee's folder. The reader sees these elsewhere: who they are and
 *  what they remember have their own tab. */
const OWN_RECORDS = new Set(['agents.md', 'claude.md', 'soul.md', 'memory.md', 'bot.json'])
const OWN_RECORD_FOLDERS = ['memory', 'skills', 'import']

export type BotRecentFiles = {
  files: BotGroupSharedFileEntry[]
  truncated: boolean
  folderExists: boolean
}

type RecentFilesRuntime = Pick<Partial<OrcaRuntimeService>, 'listFolderWorkspaces'> & {
  pelagoOrg?: Pick<OrcaRuntimeService['pelagoOrg'], 'listFileAuditsBy' | 'listDepartments'>
}

function writtenFile(afterJson: string | null): PelagoExecFileAfterSnapshot | null {
  try {
    const after = JSON.parse(afterJson ?? 'null') as PelagoExecFileAfterSnapshot | null
    return after?.kind === 'exec_file_after' ? after : null
  } catch {
    return null
  }
}

/** Files the employee put into shared folders that are still there, by the record of their file changes. */
async function listSharedFilesBy(
  org: NonNullable<RecentFilesRuntime['pelagoOrg']>,
  botId: string,
  includeFullPath: boolean
): Promise<BotGroupSharedFileEntry[]> {
  const [changes, departments] = await Promise.all([
    org.listFileAuditsBy(botId, CHANGES_READ),
    org.listDepartments()
  ])
  const departmentOf = new Map(
    departments.map((department) => [
      canonicalPathKey(pelagoDepartmentDeliverablesDir(department.deptId)),
      department.name
    ])
  )
  const paths = new Map<string, string>()
  for (const { afterJson } of changes) {
    const file = writtenFile(afterJson)
    if (file && (file.zoneKind === 'shared_deliverable' || file.zoneKind === 'company_exports')) {
      paths.set(canonicalPathKey(file.path), file.path)
    }
  }
  const files = await Promise.all(
    [...paths.values()].map(async (path): Promise<BotGroupSharedFileEntry[]> => {
      const stat = await lstat(path).catch(() => null)
      if (!stat?.isFile()) {
        return []
      }
      const name = basename(path)
      const department = departmentOf.get(canonicalPathKey(dirname(path)))
      return [
        {
          relativePath: department ? `${department}/${name}` : name,
          name,
          sizeBytes: stat.size,
          updatedAt: Math.floor(stat.mtimeMs),
          ...(includeFullPath ? { fullPath: path } : {}),
          zone: 'channel'
        }
      ]
    })
  )
  return files.flat()
}

export async function listBotRecentFiles(
  runtime: RecentFilesRuntime,
  bot: Pick<Bot, 'id' | 'folder' | 'folderWorkspaceId'>,
  options: { limit?: number; includeFullPath: boolean }
): Promise<BotRecentFiles> {
  const root = await resolveBotGroupFolderPath(runtime, bot)
  if (!root) {
    return { files: [], truncated: false, folderExists: false }
  }
  const scanned = await scanConfinedDirectoryFiles(root, {
    includeFullPath: options.includeFullPath,
    zone: 'channel',
    excludeSubdirs: OWN_RECORD_FOLDERS
  })
  const shared = runtime.pelagoOrg
    ? await listSharedFilesBy(runtime.pelagoOrg, bot.id, options.includeFullPath).catch(() => [])
    : []
  const files = scanned.files
    .map(({ entry }) => entry)
    .filter(({ relativePath }) => !OWN_RECORDS.has(relativePath.toLowerCase()))
    .concat(shared)
    .sort((a, b) => b.updatedAt - a.updatedAt || a.relativePath.localeCompare(b.relativePath))
  const limit = options.limit ?? DEFAULT_RECENT_FILES
  return {
    files: files.slice(0, limit),
    truncated: scanned.truncated || files.length > limit,
    folderExists: true
  }
}
