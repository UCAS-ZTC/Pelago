// The owner's own git settings, which every `git` command reads after those of the project.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { inspectGitConfigText } from './pelago-direct-readonly-git-config'
import { readSafeRegularFileSync } from './pelago-direct-readonly-git-target'

const MAX_GLOBAL_CONFIG_BYTES = 256 * 1024

/** `git remote -v` writes an address the way `url.<base>.insteadOf` rewrites it, and that base may hold a token.
 *  Settings kept in further files are not followed, so they count as unknown. */
export function globalGitConfigMayShowPassword(home = homedir()): boolean {
  const configHome = process.env.XDG_CONFIG_HOME?.trim() || join(home, '.config')
  return [join(home, '.gitconfig'), join(configHome, 'git', 'config')].some((path) => {
    const file = readSafeRegularFileSync(path, MAX_GLOBAL_CONFIG_BYTES)
    if (file.status === 'missing') {
      return false
    }
    if (file.status !== 'ok') {
      return true
    }
    const { hasInclude, hasRemoteCredentials } = inspectGitConfigText(file.content)
    return hasInclude || hasRemoteCredentials
  })
}
