// Safe zero-symlink export & import of `~/.pelago/bots/_shared/skills/*` text files for `.pelago.json` v2 snapshots.
import { randomBytes } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import {
  PELAGO_SNAPSHOT_MAX_SKILL_FILES,
  SnapshotSharedSkillFileSchema,
  type PelagoSnapshotImportMode,
  type PelagoSnapshotSharedSkillFile
} from '../../../shared/ztc-bots/pelago-company-snapshot-schema'
import {
  isValidSnapshotSkillName,
  isValidSnapshotSkillRelPath
} from '../../../shared/ztc-bots/pelago-company-snapshot-sections'
import { botsRootFolder, botHomeFolder } from '../bot-home'
import type { Bot } from '../../../shared/bot-types'
import { ztcBotSharedSkillsEnabled } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { ztcSharedSkillsFolder } from './ztc-shared-bot-store'
import { syncZtcSharedSkillsForBot } from './ztc-shared-skills-sync'

const MAX_SKILL_FILE_BYTES = 100_000
const MAX_SKILL_WALK_DEPTH = 6

function normalizeCompare(raw: string): string {
  const cleaned =
    process.platform === 'win32' ? raw.replace(/^\\\\\?\\/, '').replace(/[\\/]+$/, '') : raw
  const resolved = resolve(cleaned)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function isStrictlyInside(candidate: string, parent: string): boolean {
  const normCandidate = normalizeCompare(candidate)
  const normParent = normalizeCompare(parent)
  const prefix = normParent.endsWith(sep) ? normParent : `${normParent}${sep}`
  return normCandidate.startsWith(prefix)
}

async function walkSkillFiles(
  skillName: string,
  dir: string,
  relPrefix: string,
  depth: number,
  out: PelagoSnapshotSharedSkillFile[],
  counters: { truncatedCount: number }
): Promise<void> {
  if (depth > MAX_SKILL_WALK_DEPTH) {
    return
  }
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.isSymbolicLink()) {
      continue
    }
    const fullPath = join(dir, entry.name)
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      await walkSkillFiles(skillName, fullPath, relPath, depth + 1, out, counters)
      continue
    }
    if (!entry.isFile() || !isValidSnapshotSkillRelPath(relPath)) {
      continue
    }
    const st = await lstat(fullPath).catch(() => null)
    if (!st || !st.isFile() || st.isSymbolicLink() || st.size > MAX_SKILL_FILE_BYTES) {
      continue
    }
    const buf = await readFile(fullPath).catch(() => null)
    if (!buf || buf.includes(0)) {
      continue
    }
    const content = buf.toString('utf8')
    if (content.length > MAX_SKILL_FILE_BYTES) {
      continue
    }
    if (out.length >= PELAGO_SNAPSHOT_MAX_SKILL_FILES) {
      counters.truncatedCount += 1
      continue
    }
    out.push({ skillName, relativePath: relPath, content })
  }
}

/** Reads UTF-8 text files under `~/.pelago/bots/_shared/skills/<skillName>/...` without following symlinks. */
export async function exportZtcSharedSkillFiles(botsRoot: string = botsRootFolder()): Promise<{
  files: PelagoSnapshotSharedSkillFile[]
  truncatedCount: number
}> {
  const skillsDir = ztcSharedSkillsFolder(botsRoot)
  const realSkillsDir = await realpath(skillsDir).catch(() => null)
  if (!realSkillsDir) {
    return { files: [], truncatedCount: 0 }
  }
  const entries = await readdir(realSkillsDir, { withFileTypes: true }).catch(() => [])
  entries.sort((a, b) => a.name.localeCompare(b.name))
  const files: PelagoSnapshotSharedSkillFile[] = []
  const counters = { truncatedCount: 0 }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !isValidSnapshotSkillName(entry.name)) {
      continue
    }
    await walkSkillFiles(entry.name, join(realSkillsDir, entry.name), '', 0, files, counters)
  }
  return { files, truncatedCount: counters.truncatedCount }
}

async function assertNoSymlinkSegments(baseDir: string, segments: readonly string[]): Promise<void> {
  let cursor = baseDir
  for (const seg of segments) {
    cursor = join(cursor, seg)
    const st = await lstat(cursor).catch(() => null)
    if (st?.isSymbolicLink()) {
      throw new Error(`Refusing to write shared skill through symlink segment "${seg}".`)
    }
  }
}

async function writeSkillFileAtomic(targetPath: string, content: string): Promise<void> {
  const tmpPath = `${targetPath}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`
  try {
    await writeFile(tmpPath, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
    await rename(tmpPath, targetPath)
  } catch (error) {
    await unlink(tmpPath).catch(() => {})
    throw error
  }
}

/** Writes snapshot shared skill text files into `~/.pelago/bots/_shared/skills` with strict symlink/path confinement. */
export async function importZtcSharedSkillFiles(
  mode: PelagoSnapshotImportMode,
  files: readonly PelagoSnapshotSharedSkillFile[],
  botsRoot: string = botsRootFolder()
): Promise<{ filesApplied: number; skillsTouched: string[] }> {
  if (files.length === 0) {
    return { filesApplied: 0, skillsTouched: [] }
  }
  const skillsDir = ztcSharedSkillsFolder(botsRoot)
  await mkdir(skillsDir, { recursive: true })
  const realSkillsDir = await realpath(skillsDir)
  let filesApplied = 0
  const skillsTouched = new Set<string>()

  for (const rawFile of files) {
    const file = SnapshotSharedSkillFileSchema.parse(rawFile)
    const relSegments = file.relativePath.split('/')
    const allSegments = [file.skillName, ...relSegments]
    const targetPath = resolve(realSkillsDir, ...allSegments)
    if (!isStrictlyInside(targetPath, realSkillsDir)) {
      throw new Error(`Shared skill path escapes shared skills root: ${file.skillName}/${file.relativePath}`)
    }
    await assertNoSymlinkSegments(realSkillsDir, allSegments)
    const existing = await lstat(targetPath).catch(() => null)
    if (existing) {
      if (existing.isSymbolicLink() || existing.isDirectory()) {
        continue
      }
      if (mode === 'merge') {
        continue
      }
    }
    const parentDir = dirname(targetPath)
    await mkdir(parentDir, { recursive: true })
    const realParent = await realpath(parentDir)
    if (realParent !== realSkillsDir && !isStrictlyInside(realParent, realSkillsDir)) {
      throw new Error(`Shared skill parent directory escapes root: ${file.skillName}`)
    }
    const safeTargetPath = join(realParent, basename(targetPath))
    await writeSkillFileAtomic(safeTargetPath, file.content)
    filesApplied += 1
    skillsTouched.add(file.skillName)
  }

  return { filesApplied, skillsTouched: [...skillsTouched] }
}

/** Imports shared skill files and re-links them into every inheriting live bot home. */
export async function importAndSyncZtcSharedSkillFiles(
  mode: PelagoSnapshotImportMode,
  files: readonly PelagoSnapshotSharedSkillFile[],
  bots: readonly Bot[],
  botsRoot: string = botsRootFolder()
): Promise<{ filesApplied: number; skillsTouched: string[] }> {
  const res = await importZtcSharedSkillFiles(mode, files, botsRoot)
  if (res.filesApplied > 0) {
    await Promise.all(
      bots.map((bot) =>
        syncZtcSharedSkillsForBot(
          botHomeFolder(bot, botsRoot),
          ztcBotSharedSkillsEnabled(bot),
          botsRoot
        ).catch(() => {})
      )
    )
  }
  return res
}
