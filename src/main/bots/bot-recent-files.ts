// The newest ordinary files in an employee's own folder, for the Files tab of their profile: what they
// made in a chat is there too, not only what a task delivered.
import type { Bot } from '../../shared/bot-types'
import type { BotGroupSharedFileEntry } from '../../shared/bots/bot-group'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { scanConfinedDirectoryFiles } from './bot-group-file-scan-core'
import { resolveBotGroupFolderPath } from './bot-group-files'

const DEFAULT_RECENT_FILES = 12

/** What Pelago itself keeps in an employee's folder. The reader sees these elsewhere: who they are and
 *  what they remember have their own tab. */
const OWN_RECORDS = new Set(['agents.md', 'claude.md', 'soul.md', 'memory.md', 'bot.json'])
const OWN_RECORD_FOLDERS = ['memory', 'skills', 'import']

export type BotRecentFiles = {
  files: BotGroupSharedFileEntry[]
  truncated: boolean
  folderExists: boolean
}

export async function listBotRecentFiles(
  runtime: Pick<Partial<OrcaRuntimeService>, 'listFolderWorkspaces'>,
  bot: Pick<Bot, 'folder' | 'folderWorkspaceId'>,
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
  const files = scanned.files
    .map(({ entry }) => entry)
    .filter(({ relativePath }) => !OWN_RECORDS.has(relativePath.toLowerCase()))
    .sort((a, b) => b.updatedAt - a.updatedAt || a.relativePath.localeCompare(b.relativePath))
  const limit = options.limit ?? DEFAULT_RECENT_FILES
  return {
    files: files.slice(0, limit),
    truncated: scanned.truncated || files.length > limit,
    folderExists: true
  }
}
