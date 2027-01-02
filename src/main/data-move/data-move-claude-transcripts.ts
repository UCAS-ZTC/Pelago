// Claude keeps the transcript of a chat in a folder named after the place where the chat ran, and
// continues a chat only from there. The employees' places have new names now, so their transcripts get a
// second name below the new ones. Nothing is taken away: the old names lead to the same files.
import { copyFile, link, lstat, mkdir, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  claudeProjectBucketNameBelowScope,
  encodeClaudeProjectPath,
  mayBeHashedClaudeProjectBucketName
} from '../ai-vault/scanners/claude/claude-project-dir-encoding'
import { journalRoot, type DataMovePlan } from './data-move-plan'
import { errorCode } from './data-move-put-off'

export type CarriedTranscripts = {
  folders: number
  files: number
  /** Folders whose name Claude cut short: the new name cannot be told. Their chats begin anew. */
  cutNames: string[]
  failed: string[]
}

/** The places Claude itself looks in; the accounts inside Pelago are found in the data folder. */
export function claudeProjectFolders(homeDir: string, env: NodeJS.ProcessEnv): string[] {
  const named = env.CLAUDE_CONFIG_DIR?.trim()
  return [join(homeDir, '.claude', 'projects'), ...(named ? [join(named, 'projects')] : [])]
}

export async function carryClaudeTranscripts(
  plan: DataMovePlan,
  projectFolders: readonly string[]
): Promise<CarriedTranscripts> {
  const carried: CarriedTranscripts = { folders: 0, files: 0, cutNames: [], failed: [] }
  // Of the home folder only the employees: `.orca` is also how the names of its neighbours begin.
  const scopes = plan.roots.map((root) => {
    const below = (folder: string): string =>
      encodeClaudeProjectPath(root.roles.includes('data') ? folder : join(folder, 'bots'))
    return { from: below(root.from), to: below(root.to) }
  })
  for (const projects of await distinctFolders(plan, projectFolders)) {
    for (const bucket of await readdir(projects).catch(() => [])) {
      for (const { from, to } of scopes) {
        const rest = claudeProjectBucketNameBelowScope(bucket, from)
        if (rest === null) {
          continue
        }
        const name = rest === '' ? to : `${to}-${rest}`
        if (
          mayBeHashedClaudeProjectBucketName(bucket) ||
          mayBeHashedClaudeProjectBucketName(name)
        ) {
          carried.cutNames.push(bucket)
        } else {
          carried.folders += 1
          await giveSecondNames(join(projects, bucket), join(projects, name), carried)
        }
        break
      }
    }
  }
  return carried
}

/** An account's folder is often a link to the common one. */
async function distinctFolders(
  plan: DataMovePlan,
  projectFolders: readonly string[]
): Promise<string[]> {
  const profiles = join(journalRoot(plan).to, 'claude-profiles')
  const accounts = (await readdir(profiles).catch(() => [])).map((account) =>
    join(profiles, account, 'home', 'projects')
  )
  const real = await Promise.all(
    [...projectFolders, ...accounts].map((folder) => realpath(folder).catch(() => null))
  )
  return [...new Set(real.filter((folder) => folder !== null))]
}

/**
 * Where two names of one file were not possible, the other name holds a copy of an earlier day. When it
 * is only the beginning of the present transcript, it makes room; anything else stays.
 */
async function takeAwayBeginning(source: string, target: string): Promise<void> {
  const [now, before] = await Promise.all(
    [source, target].map((path) => lstat(path).catch(() => null))
  )
  if (!now || !before || before.ino === now.ino || before.size >= now.size) {
    return
  }
  const [whole, beginning] = await Promise.all([readFile(source), readFile(target)])
  if (whole.subarray(0, beginning.length).equals(beginning)) {
    await rm(target)
  }
}

async function giveSecondNames(
  from: string,
  to: string,
  carried: CarriedTranscripts
): Promise<void> {
  const stats = await lstat(from).catch(() => null)
  if (!stats?.isDirectory()) {
    return
  }
  await mkdir(to, { recursive: true })
  for (const entry of await readdir(from, { withFileTypes: true }).catch(() => [])) {
    const source = join(from, entry.name)
    const target = join(to, entry.name)
    if (entry.isDirectory()) {
      await giveSecondNames(source, target, carried)
    } else if (entry.isFile()) {
      try {
        await takeAwayBeginning(source, target)
        await link(source, target).catch(async (error: unknown) => {
          if (errorCode(error) === 'EEXIST') {
            throw error
          }
          await copyFile(source, target)
        })
        carried.files += 1
      } catch (error) {
        // A name that exists is from an earlier try, or Claude has already begun there.
        if (errorCode(error) !== 'EEXIST') {
          carried.failed.push(source)
        }
      }
    }
  }
}
