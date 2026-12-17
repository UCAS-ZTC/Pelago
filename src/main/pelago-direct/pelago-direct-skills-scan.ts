// Contained filesystem scanning and prompt section formatting for Pelago Direct skills.
import { lstat, open, readdir, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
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
const MAX_DIRECT_SKILLS_SECTION_CHARS = 12_000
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

export function formatDirectSkillsSection(
  ownSkills: readonly DirectDiscoveredSkill[],
  sharedSkills: readonly DirectDiscoveredSkill[],
  ownHeading = '### Your Skills',
  globalSkills: readonly DirectDiscoveredSkill[] = []
): string | null {
  if (ownSkills.length === 0 && sharedSkills.length === 0 && globalSkills.length === 0) {
    return null
  }
  const lines: string[] = [
    '## Available Skills',
    '',
    'When a task matches a skill below, call `read_file` on its `SKILL.md` path first and follow its workflow:'
  ]
  let size = lines.join('\n').length
  const pushBounded = (line: string): boolean => {
    if (size + line.length + 1 > MAX_DIRECT_SKILLS_SECTION_CHARS) {
      return false
    }
    lines.push(line)
    size += line.length + 1
    return true
  }
  const appendGroup = (heading: string, skills: readonly DirectDiscoveredSkill[]): void => {
    if (skills.length === 0) {
      return
    }
    if (!pushBounded('') || !pushBounded(heading)) {
      return
    }
    for (let i = 0; i < skills.length; i += 1) {
      const skill = skills[i]!
      const line = skill.description
        ? `- ${skill.name}: ${skill.description} → ${skill.skillFile}`
        : `- ${skill.name} → ${skill.skillFile}`
      if (!pushBounded(line)) {
        lines.push(`- ${skills.length - i} more skills not listed`)
        break
      }
    }
  }
  appendGroup(ownHeading, ownSkills)
  appendGroup('### Shared Company Skills', sharedSkills)
  appendGroup('### User Global Skills', globalSkills)
  return lines.join('\n')
}
