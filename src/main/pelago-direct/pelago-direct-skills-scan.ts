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
  /** The search that finds a skill of this group and tells what it does. */
  search?: string
}

/** Folder names, because the path to each SKILL.md follows from them. */
function namesByFolder(group: DirectSkillGroup, maxNames = MAX_NAMES): string[] {
  const byParent = new Map<string, string[]>()
  for (const skill of group.skills) {
    const folder = dirname(skill.skillFile)
    const names = byParent.get(dirname(folder)) ?? []
    names.push(cleanSingleLine(basename(folder)))
    byParent.set(dirname(folder), names)
  }
  return [...byParent].map(([parent, names]) => {
    const rest = names.length - maxNames
    const more = rest > 0 ? `, and ${rest} more: ${group.search ? `${group.search} finds them` : 'list that folder'}` : ''
    const lookUp = group.search ? `; ${group.search} tells what it does` : ''
    return `${names.length} by name only. Read \`${join(parent, '<name>', 'SKILL.md')}\` when a name fits your task${lookUp}: ${names.slice(0, maxNames).join(', ')}${more}`
  })
}

const SECTION_TITLE = 'Available Skills'
export const MEANT_FOR_YOU_HEADING = '### Company Skills Meant for You'
export const COMPANY_SKILLS_HEADING = '### Shared Company Skills'
const COMPANY_SKILL_HEADINGS = new Set([MEANT_FOR_YOU_HEADING, COMPANY_SKILLS_HEADING])
export const COMPANY_SKILL_SEARCH = '`shared_memory_read` (`scope: "company"`, `query`)'
const NAMED_SKILLS_RE =
  /^\d+ by name only\. Read `(.+)[\\/]<name>[\\/]SKILL\.md` .*?(?:fits your task|tells what it does): (.+)$/
const DESCRIBED_SKILL_RE = /^- .* \u2192 (\S.*[\\/]SKILL\.md)$/

/**
 * The same section for a model with little room: skills by name only, with the way to read them. Null for any other
 * section of the instructions. Lines that are no skill, such as how to borrow one, stay as they are.
 */
export function skillsSectionByName(section: string, maxBytes: number): string | null {
  if (!section.startsWith(`## ${SECTION_TITLE}\n`)) {
    return null
  }
  // A group with more names than the room allows says how many are left and how to find them.
  for (let maxNames = MAX_NAMES; maxNames > 0; maxNames = Math.floor(maxNames / 2)) {
    const text = describedByName(section, maxNames)
    if (Buffer.byteLength(text, 'utf8') <= maxBytes) {
      return text
    }
  }
  return null
}

/** The skills a line of the section stands for: one with its description, or many by name. */
function skillFilesIn(line: string): string[] {
  const described = DESCRIBED_SKILL_RE.exec(line)?.[1]
  const [, parent, names] = NAMED_SKILLS_RE.exec(line) ?? []
  return described
    ? [described]
    : parent && names
      ? names.split(', ').map((name) => join(parent, name, 'SKILL.md'))
      : []
}

function describedByName(section: string, maxNames: number): string {
  const lines: string[] = []
  let heading = ''
  let described: DirectDiscoveredSkill[] = []
  const flush = (): void => {
    if (described.length > 0) {
      const search = COMPANY_SKILL_HEADINGS.has(heading) ? COMPANY_SKILL_SEARCH : undefined
      lines.push(...namesByFolder({ heading, skills: described, ...(search ? { search } : {}) }, maxNames))
    }
    described = []
  }
  for (const line of section.split('\n')) {
    heading = line.startsWith('### ') ? line : heading
    const files = skillFilesIn(line)
    if (files.length > 0) {
      described.push(...files.map((skillFile) => ({ name: '', description: '', skillFile })))
    } else {
      flush()
      lines.push(line)
    }
  }
  flush()
  return lines.join('\n')
}

/** Every skill of every group is in it: with its description, or where there are too many to choose from, by name. */
export function formatDirectSkillsSection(groups: readonly DirectSkillGroup[]): string | null {
  const filled = groups.filter((group) => group.skills.length > 0)
  if (filled.length === 0) {
    return null
  }
  const total = filled.reduce((sum, group) => sum + group.skills.length, 0)
  const lines = [
    `## ${SECTION_TITLE}`,
    '',
    'Before you begin, call `read_file` on the `SKILL.md` of each skill below that fits the task or a part of it, and follow them; one task can need several:'
  ]
  for (const group of filled) {
    const isInFull = total <= EASY_CHOICE || (group.isOwn && group.skills.length <= MAX_LISTED_IN_FULL)
    lines.push('', group.heading, ...(isInFull ? group.skills.map(skillLine) : namesByFolder(group)))
  }
  return lines.join('\n')
}
