// The shared skills pool on disk (`_shared/skills`): reads it, writes a skill in one step, and parks removed ones
// in `_shared/removed-skills` so that the audit record can bring them back byte for byte.
import { createHash, randomUUID } from 'node:crypto'
import type { Dirent } from 'node:fs'
import { lstat, mkdir, readdir, readlink, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import type { PelagoSharedSkillEntry } from '../../../shared/ztc-bots/pelago-shared-skill-contract'
import { PELAGO_SHARED_SKILL_MAX_FILE_BYTES } from '../../../shared/ztc-bots/pelago-shared-skill-limits'
import { ztcBotSharedSkillsEnabled } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { isENOENT } from '../../filesystem/local-file-io/filesystem-path-containment'
import { renameWithWindowsRetry } from '../../filesystem/windows-rename-retry'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { botHomeFolder, botsRootFolder } from '../bot-home'
import { admittedSkill } from '../bot-skill-projects'
import { readRegularFileBytesSafe } from '../pelago-org/pelago-exec-snapshot-blobs'
import { writeBotHomeRegularFileSafe } from '../pelago-org/pelago-subordinate-fs-safe'
import { ensureZtcSharedBotFolder } from './ztc-shared-folder'
import { assertSafeZtcSharedDir } from './ztc-shared-safe-fs'
import { syncZtcSharedSkillsForBot } from './ztc-shared-skills-sync'

const REMOVED_SKILLS_FOLDER = 'removed-skills'
const MAX_TREE_ENTRIES = 500

export type SharedSkillFile = { path: string; content: string }

export type SharedSkillTreeFile = {
  path: string
  bytes: number
  /** Null for a link, a binary file, or one over the size limit. */
  text: string | null
  /** Changes whenever the file does. */
  mark: string
}

const poolQueues = new Map<string, Promise<void>>()

/** One change of the pool at a time. */
export function serializedSharedSkillOp<T>(operation: () => Promise<T>): Promise<T> {
  return runKeyedSerializedOperation(poolQueues, 'shared-skills', operation)
}

async function assertRealFolder(folder: string, label: string): Promise<void> {
  const info = await lstat(folder)
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new InvalidArgumentError(
      `The ${label} folder is a link to another place, so nothing was read or changed there. Only the owner can change it.`
    )
  }
}

/** The pool's real folder; refuses a linked one, which could be the owner's own skills folder. */
async function poolFolder(botsRoot: string): Promise<string> {
  await ensureZtcSharedBotFolder(undefined, botsRoot)
  const folder = join(await assertSafeZtcSharedDir(botsRoot), 'skills')
  await assertRealFolder(folder, 'shared skills')
  return folder
}

async function poolEntries(pool: string): Promise<Dirent[]> {
  const entries = await readdir(pool, { withFileTypes: true })
  return entries
    .filter((entry) => !entry.name.startsWith('.') && (entry.isDirectory() || entry.isSymbolicLink()))
    .sort((a, b) => a.name.localeCompare(b.name))
}

async function describeEntry(pool: string, entry: Dirent): Promise<PelagoSharedSkillEntry> {
  if (entry.isSymbolicLink()) {
    return { entry: entry.name, name: entry.name, description: '', problem: 'link' }
  }
  const skill = await admittedSkill(join(pool, entry.name, 'SKILL.md'))
  return skill
    ? { entry: entry.name, name: skill.name, description: skill.description }
    : { entry: entry.name, name: entry.name, description: '', problem: 'no_skill_file' }
}

export async function listSharedSkillPool(
  botsRoot: string = botsRootFolder()
): Promise<PelagoSharedSkillEntry[]> {
  const pool = await poolFolder(botsRoot)
  return Promise.all((await poolEntries(pool)).map((entry) => describeEntry(pool, entry)))
}

/** Finds by what is really in the pool, so a name can never lead anywhere else. */
async function findEntry(pool: string, name: string): Promise<Dirent | null> {
  const entries = await poolEntries(pool)
  const lower = name.trim().toLowerCase()
  return (
    entries.find((entry) => entry.name === name.trim()) ??
    entries.find((entry) => entry.name.toLowerCase() === lower) ??
    null
  )
}

function decodeText(bytes: Buffer): string | null {
  if (bytes.includes(0)) {
    return null
  }
  const text = bytes.toString('utf8')
  return Buffer.from(text, 'utf8').equals(bytes) ? text : null
}

async function readTree(root: string): Promise<SharedSkillTreeFile[]> {
  const files: SharedSkillTreeFile[] = []
  let seen = 0
  const walk = async (folder: string, prefix: string): Promise<void> => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      seen += 1
      if (seen > MAX_TREE_ENTRIES) {
        throw new InvalidArgumentError(
          `This shared skill holds more than ${MAX_TREE_ENTRIES} files and folders. Only the owner can change it, in the shared folder.`
        )
      }
      const full = join(folder, entry.name)
      const path = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isSymbolicLink()) {
        files.push({ path, bytes: 0, text: null, mark: `link:${await readlink(full)}` })
      } else if (entry.isDirectory()) {
        await walk(full, path)
      } else if (entry.isFile()) {
        const read = await readRegularFileBytesSafe(full, PELAGO_SHARED_SKILL_MAX_FILE_BYTES)
        if (read.kind === 'ok') {
          const { bytes, sha256 } = read
          files.push({ path, bytes: bytes.byteLength, text: decodeText(bytes), mark: sha256 })
        } else if (read.kind === 'oversized') {
          const { mtimeMs } = await lstat(full)
          const bytes = read.byteLength
          files.push({ path, bytes, text: null, mark: `large:${bytes}:${mtimeMs}` })
        }
      }
    }
  }
  await walk(root, '')
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

function treeSha256(files: readonly SharedSkillTreeFile[]): string {
  return createHash('sha256')
    .update(JSON.stringify(files.map(({ path, mark }) => [path, mark])))
    .digest('hex')
}

export type LiveSharedSkill = PelagoSharedSkillEntry & {
  files: SharedSkillTreeFile[]
  sha256: string
}

/** A skill as it is in the pool now; null when there is none of that name. A link is never followed. */
export async function readSharedSkill(
  name: string,
  botsRoot: string = botsRootFolder()
): Promise<LiveSharedSkill | null> {
  const pool = await poolFolder(botsRoot)
  const entry = await findEntry(pool, name)
  if (!entry) {
    return null
  }
  const full = join(pool, entry.name)
  const files: SharedSkillTreeFile[] = entry.isSymbolicLink()
    ? [{ path: '', bytes: 0, text: null, mark: `link:${await readlink(full)}` }]
    : await readTree(full)
  return { ...(await describeEntry(pool, entry)), files, sha256: treeSha256(files) }
}

async function removedFolder(pool: string): Promise<string> {
  const folder = join(dirname(pool), REMOVED_SKILLS_FOLDER)
  await mkdir(folder, { recursive: true })
  await assertRealFolder(folder, 'removed skills')
  return folder
}

async function moveOrExplain(from: string, to: string, skill: string): Promise<void> {
  try {
    await renameWithWindowsRetry(from, to)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code
    if (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES') {
      throw new InvalidArgumentError(
        `Another program is using the files of the shared skill "${skill}", so nothing was changed. Try again in a moment.`
      )
    }
    throw error
  }
}

/** Takes a skill out of the pool and returns the name it is kept under. */
export async function parkSharedSkill(
  entry: string,
  botsRoot: string = botsRootFolder()
): Promise<string> {
  const pool = await poolFolder(botsRoot)
  const kept = `${entry}-${randomUUID().slice(0, 8)}`
  await moveOrExplain(join(pool, entry), join(await removedFolder(pool), kept), entry)
  return kept
}

/** Puts a parked skill back under its old name; the place must be free. */
export async function restoreParkedSharedSkill(
  kept: string,
  entry: string,
  botsRoot: string = botsRootFolder()
): Promise<void> {
  for (const name of [kept, entry]) {
    if (!name || name.startsWith('.') || basename(name) !== name || /[\\/]/.test(name)) {
      throw new InvalidArgumentError('Invalid shared skill name in the audit record.')
    }
  }
  const pool = await poolFolder(botsRoot)
  const from = join(await removedFolder(pool), kept)
  const stillKept = await lstat(from).catch((error: unknown) =>
    isENOENT(error) ? null : Promise.reject(error)
  )
  if (!stillKept) {
    throw new InvalidArgumentError(`The kept copy of the shared skill "${entry}" is no longer there.`)
  }
  if (await findEntry(pool, entry)) {
    throw new InvalidArgumentError(
      `There is a shared skill "${entry}" again, so the earlier one was not put back over it.`
    )
  }
  await moveOrExplain(from, join(pool, entry), entry)
}

/** Writes the files beside the pool's skills first, so employees never see half a skill. */
export async function writeSharedSkill(
  entry: string,
  files: readonly SharedSkillFile[],
  botsRoot: string = botsRootFolder()
): Promise<void> {
  const pool = await poolFolder(botsRoot)
  const staging = `.adding-${randomUUID()}`
  try {
    for (const file of files) {
      await writeBotHomeRegularFileSafe(pool, [staging, ...file.path.split('/')], file.content)
    }
    await moveOrExplain(join(pool, staging), join(pool, entry), entry)
  } catch (error) {
    await rm(join(pool, staging), { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}

/** Gives every inheriting employee the pool as it is now. */
export async function relinkSharedSkills(
  bots: readonly Bot[],
  botsRoot: string = botsRootFolder()
): Promise<void> {
  await Promise.all(
    bots.map((bot) =>
      syncZtcSharedSkillsForBot(
        botHomeFolder(bot, botsRoot),
        ztcBotSharedSkillsEnabled(bot),
        botsRoot
      ).catch(() => undefined)
    )
  )
}
