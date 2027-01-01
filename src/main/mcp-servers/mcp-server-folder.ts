// The folder a tool server of this computer's list starts in, for a program that reads its settings from there. It is
// held to the same places as a folder the owner names for an employee.
import { realpath, stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import type { BotToolServer } from '../../shared/bot-tools'
import { isForbiddenOwnerNamedPath } from '../bots/owner-named-places/owner-named-path-policy'
import { explainForbiddenOwnerNamedPath } from '../bots/owner-named-places/owner-named-write-policy'
import { ToolReasonError } from '../bots/pelago-company-tools/pelago-tool-reason'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'

export class ToolFolderError extends ToolReasonError {
  constructor(message: string) {
    super(message, 'folder_missing')
  }
}

/** The folder as it is, or why it cannot be used, in words for the owner. */
export async function toolFolder(given: string): Promise<string> {
  if (!isAbsolute(given)) {
    throw new ToolFolderError(`\u8bf7\u586b\u5b8c\u6574\u7684\u6587\u4ef6\u5939\u4f4d\u7f6e\u3002(Enter the full path of the folder: "${given}".)`)
  }
  const folder = resolve(windowsFsPath(given))
  const real = await realpath(folder).catch(() => null)
  const refused = [folder, ...(real ? [real] : [])].find((path) => isForbiddenOwnerNamedPath(path))
  if (refused) {
    throw new ToolFolderError(explainForbiddenOwnerNamedPath(refused, 'read'))
  }
  if (!real || !(await stat(real)).isDirectory()) {
    throw new ToolFolderError(`\u627e\u4e0d\u5230\u8fd9\u4e2a\u6587\u4ef6\u5939\u3002(There is no folder "${folder}".)`)
  }
  return real
}

/** `server` with its folder checked; one without a folder as it is. */
export async function withCheckedFolder<T extends BotToolServer>(server: T): Promise<T> {
  return 'command' in server && server.cwd ? { ...server, cwd: await toolFolder(server.cwd) } : server
}
