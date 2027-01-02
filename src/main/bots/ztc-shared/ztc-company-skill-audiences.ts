// Which saved "for whom" entries hold for the company skills that are there now. Anybody may remove a skill's folder,
// by hand too, and put another of the same name there later; so a skill that is not for everybody carries a small mark
// in its folder, and an entry holds only for the folder with its mark.
import { randomUUID } from 'node:crypto'
import { lstat, readdir, readFile, readlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  audienceOfSkill,
  mergeSkillAudiences,
  readSkillAudiences,
  type SkillAudience
} from '../../../shared/ztc-bots/pelago-skill-audience'
import { ZTC_SHARED_DEFAULTS_FILE } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { botsRootFolder } from '../bot-home'
import { ztcSharedBotsFolder, ztcSharedSkillsFolder } from './ztc-shared-folder'

export const SKILL_MARK_FILE = '.pelago-skill-mark'
const MAX_MARK_BYTES = 200

const isMissing = (error: unknown): boolean => (error as NodeJS.ErrnoException)?.code === 'ENOENT'

/**
 * The mark of a skill's folder; a link is known by where it points, so that nothing is written at its target.
 * Null: it has none. Undefined: it cannot be read just now, which says nothing.
 */
async function markOfSkill(skillsDir: string, folder: string): Promise<string | null | undefined> {
  const path = join(skillsDir, folder)
  try {
    const entry = await lstat(path)
    if (entry.isSymbolicLink()) {
      return `link:${await readlink(path)}`
    }
    const markFile = join(path, SKILL_MARK_FILE)
    const mark = await lstat(markFile)
    return mark.isFile() && mark.size <= MAX_MARK_BYTES
      ? (await readFile(markFile, 'utf8')).trim() || null
      : null
  } catch (error) {
    return isMissing(error) ? null : undefined
  }
}

async function ensureMark(skillsDir: string, folder: string): Promise<string | null | undefined> {
  const known = await markOfSkill(skillsDir, folder)
  if (known) {
    return known
  }
  // `wx`: never through a link somebody put there, and never over another writer's mark.
  await writeFile(join(skillsDir, folder, SKILL_MARK_FILE), `${randomUUID()}\n`, {
    flag: 'wx',
    mode: 0o600
  }).catch(() => undefined)
  return markOfSkill(skillsDir, folder)
}

/** Null: the folder of the company skills cannot be read just now. */
async function skillFolders(skillsDir: string): Promise<string[] | null> {
  const entries = await readdir(skillsDir, { withFileTypes: true }).catch(() => null)
  return (
    entries
      ?.filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && !entry.name.startsWith('.'))
      .map((entry) => entry.name) ?? null
  )
}

/** The entries whose skill is still there, under its name of today: a renamed folder takes its entry along. */
export async function skillAudiencesInForce(
  saved: readonly SkillAudience[],
  botsRoot: string = botsRootFolder()
): Promise<SkillAudience[]> {
  const skillsDir = ztcSharedSkillsFolder(botsRoot)
  const folders = saved.length > 0 ? await skillFolders(skillsDir) : null
  if (folders === null) {
    return [...saved]
  }
  const held = await Promise.all(
    folders.map(async (folder) => {
      const mark = await markOfSkill(skillsDir, folder)
      const byName = audienceOfSkill(saved, folder)
      if (byName && (mark === undefined || byName.mark === mark)) {
        return [{ ...byName, skill: folder }]
      }
      // A copy beside the original has the same mark; only a folder whose old name is gone was renamed.
      const renamed = saved.find(
        (entry) => mark && entry.mark === mark && !folders.some((name) => audienceOfSkill([entry], name))
      )
      return renamed ? [{ ...renamed, skill: folder }] : []
    })
  )
  return mergeSkillAudiences([], held.flat())
}

/** What holds now, read from the company settings; unreadable settings hold nobody back from a skill. */
export async function readSkillAudiencesInForce(
  botsRoot: string = botsRootFolder()
): Promise<SkillAudience[]> {
  const path = join(ztcSharedBotsFolder(botsRoot), ZTC_SHARED_DEFAULTS_FILE)
  try {
    const defaults: unknown = JSON.parse(await readFile(path, 'utf8'))
    const saved =
      defaults && typeof defaults === 'object' && 'skillAudiences' in defaults
        ? defaults.skillAudiences
        : null
    return await skillAudiencesInForce(readSkillAudiences(saved), botsRoot)
  } catch {
    return []
  }
}

/** A change made ready for saving: every skill it names must be there, and gets its mark. */
export async function markSkillAudiences(
  patch: readonly Omit<SkillAudience, 'mark'>[],
  botsRoot: string = botsRootFolder()
): Promise<SkillAudience[]> {
  const skillsDir = ztcSharedSkillsFolder(botsRoot)
  const folders = (await skillFolders(skillsDir)) ?? []
  return Promise.all(
    patch.map(async (entry) => {
      const folder = folders.find((name) => audienceOfSkill([entry], name))
      if (!folder) {
        throw new Error(`There is no company skill "${entry.skill}".`)
      }
      if (entry.departmentIds.length + entry.employeeIds.length === 0) {
        return { ...entry, skill: folder }
      }
      const mark = await ensureMark(skillsDir, folder)
      if (!mark) {
        throw new Error(`Pelago cannot write in the folder of the company skill "${folder}".`)
      }
      return { ...entry, skill: folder, mark }
    })
  )
}
