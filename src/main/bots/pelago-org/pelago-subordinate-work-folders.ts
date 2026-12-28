// The work folders of the employees below a manager. The manager may read them to check a result, never change
// them.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { managerMayReadEmployee } from '../../../shared/ztc-bots/pelago-org-authority'
import { botHomeFolder, botsRootFolder } from '../bot-home'
import { resolveCanonicalDir } from '../pelago-shared-deliverables'

const MAX_FOLDERS = 100

export async function subordinateWorkFolders(input: {
  manager: Bot
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  botsRoot?: string
}): Promise<string[]> {
  const { manager, bots, departments } = input
  const below = bots
    .filter((bot) => managerMayReadEmployee(manager, bot, bots, departments))
    .slice(0, MAX_FOLDERS)
  if (below.length === 0) {
    return []
  }
  const root = await resolveCanonicalDir(input.botsRoot ?? botsRootFolder(), false)
  if (!root) {
    return []
  }
  const folders = await Promise.all(
    below.map((bot) => resolveCanonicalDir(botHomeFolder(bot, root), false, root))
  )
  return folders.filter((folder): folder is string => folder !== null && folder !== root)
}

export function appendSubordinateWorkFoldersSection(
  base: string,
  folders: readonly string[]
): string {
  return folders.length === 0
    ? base
    : `${base}\n\n### Work Folders of the Employees Below You\nWhen they report a file, read it at the path they give with \`read_file\` (or \`list_files\` / \`grep\`) to check it. You cannot change files there; send the work back instead.`
}
