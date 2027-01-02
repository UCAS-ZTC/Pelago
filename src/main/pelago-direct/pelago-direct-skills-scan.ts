// Contained filesystem scanning and prompt section formatting for Pelago Direct skills.
import { lstat, open, readdir, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { skillLine } from '../../shared/skills/company-skill-words'
import {
  declaredSkillMetadata,
  summarizeSkillMarkdown
} from '../../shared/skills/discovery/skill-metadata'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { assertNoSymlinkBetween } from './pelago-direct-path-sandbox'

export type DirectDiscoveredSkill = {
  name: string
  description: string
  skillFile: string
}

const MAX_SKILL_HEADER_BYTES = 64 * 1024
const CONTROL_CHAR_RE = /\p{Cc}+/gu

function cleanSingleLine(value: string): string {
  return value.replace(CONTROL_CHAR_RE, ' ').replace(/\s+/g, ' ').trim()
}

async function readSkillHeader(skillFile: string): Promise<string | null> {
  try {
    const fh = await open(skillFile, 'r')
    try {
      const st = await fh.stat()
      if (!st.isFile()) {
        return null
      }
      const len = Math.min(st.size, MAX_SKILL_HEADER_BYTES)
      const buf = Buffer.alloc(len)
      const { bytesRead } = await fh.read(buf, 0, len, 0)
      return buf.toString('utf8', 0, bytesRead)
    } finally {
      await fh.close()
    }
  } catch {
    return null
  }
}

export async function scanContainedSkillsDir(
  skillsDir: string
): Promise<{ realDir: string; skills: DirectDiscoveredSkill[]; skillDirs: string[] } | null> {
  const realDir = await realpath(skillsDir).catch(() => null)
  if (!realDir) {
    return null
  }
  const dirStat = await stat(realDir).catch(() => null)
  if (!dirStat?.isDirectory()) {
    return null
  }
  const entries = await readdir(realDir, { withFileTypes: true }).catch(() => [])
  const skills: DirectDiscoveredSkill[] = []
  const skillDirs: string[] = []
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isDirectory() || entry.isSymbolicLink()) {
      continue
    }
    const candidateDir = join(realDir, entry.name)
    const realEntryDir = await realpath(candidateDir).catch(() => null)
    if (!realEntryDir || !isDescendantOrEqual(realEntryDir, realDir) || realEntryDir === realDir) {
      continue
    }
    const skillFile = join(realEntryDir, 'SKILL.md')
    const fileStat = await lstat(skillFile).catch(() => null)
    if (!fileStat || fileStat.isSymbolicLink() || !fileStat.isFile()) {
      continue
    }
    const text = await readSkillHeader(skillFile)
    if (text === null) {
      continue
    }
    const declared = declaredSkillMetadata(text)
    const summary = declared ?? summarizeSkillMarkdown(text)
    const name = cleanSingleLine(summary.name || entry.name)
    const description = cleanSingleLine(summary.description || '')
    skills.push({ name: name || entry.name, description, skillFile })
    skillDirs.push(realEntryDir)
  }
  skills.sort((a, b) => a.name.localeCompare(b.name))
  return { realDir, skills, skillDirs }
}

export async function resolveSafeContainedSubdir(
  rootReal: string,
  subPath: string
): Promise<string | null> {
  const st = await lstat(subPath).catch(() => null)
  if (!st || st.isSymbolicLink() || !st.isDirectory()) {
    return null
  }
  const safe = await assertNoSymlinkBetween(rootReal, subPath)
    .then(() => true)
    .catch(() => false)
  if (!safe) {
    return null
  }
  const realSub = await realpath(subPath).catch(() => null)
  if (!realSub || !isDescendantOrEqual(realSub, rootReal) || realSub === rootReal) {
    return null
  }
  return realSub
}

// From about 30 on, choosing among descriptions goes wrong more and more often, and fewer skills are used at all; a
// short first choice, then a closer look, keeps working.
const EASY_CHOICE = 30
// No employee comes near this; only a folder somebody filled by accident does.
const MAX_LISTED_IN_FULL = 200
const MAX_NAMES = 2_000

export type DirectSkillGroup = {
  heading: string
  skills: readonly DirectDiscoveredSkill[]
  /** What the employee works with every day: listed with descriptions however many skills there are beside it. */
  isOwn?: boolean
  /** How to look up what a skill of this group does without opening it. */
  lookUp?: string
}

/** Folder names, because the path to each SKILL.md follows from them. */
function namesByFolder(group: DirectSkillGroup): string[] {
  const byParent = new Map<string, string[]>()
  for (const skill of group.skills) {
    const folder = dirname(skill.skillFile)
    const names = byParent.get(dirname(folder)) ?? []
    names.push(cleanSingleLine(basename(folder)))
    byParent.set(dirname(folder), names)
  }
  return [...byParent].map(([parent, names]) => {
    const rest = names.length - MAX_NAMES
    const more = rest > 0 ? `, and ${rest} more: list that folder` : ''
    const lookUp = group.lookUp ? `; ${group.lookUp}` : ''
    return `By name only, because there are ${names.length}. Read \`${join(parent, '<name>', 'SKILL.md')}\` when a name fits your task${lookUp}: ${names.slice(0, MAX_NAMES).join(', ')}${more}`
  })
}

/** Every skill of every group is in it: with its description, or where there are too many to choose from, by name. */
export function formatDirectSkillsSection(groups: readonly DirectSkillGroup[]): string | null {
  const filled = groups.filter((group) => group.skills.length > 0)
  if (filled.length === 0) {
    return null
  }
  const total = filled.reduce((sum, group) => sum + group.skills.length, 0)
  const lines = [
    '## Available Skills',
    '',
    'When a task matches a skill below, call `read_file` on its `SKILL.md` path first and follow its workflow:'
  ]
  for (const group of filled) {
    const isInFull = total <= EASY_CHOICE || (group.isOwn && group.skills.length <= MAX_LISTED_IN_FULL)
    lines.push('', group.heading, ...(isInFull ? group.skills.map(skillLine) : namesByFolder(group)))
  }
  return lines.join('\n')
}
