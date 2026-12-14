// Discovers Bot Own Skills, Company Shared Skills, and Verified Linked Project Skill dirs for Pelago Direct.
import { lstat, open, readdir, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../shared/bot-types'
import { BOT_OWN_SKILLS_FOLDER } from '../../shared/bots/bot-package'
import {
  declaredSkillMetadata,
  summarizeSkillMarkdown
} from '../../shared/skills/discovery/skill-metadata'
import { ztcBotSharedSkillsEnabled } from '../../shared/ztc-bots/ztc-shared-bot-contract'
import { botsRootFolder } from '../bots/bot-home'
import { ztcSharedSkillsFolder } from '../bots/ztc-shared/ztc-shared-bot-store'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import {
  linkedSkillsSection,
  type LinkedSkillProject
} from '../native-chat/native-chat-skill-roots'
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

async function scanContainedSkillsDir(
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

async function collectVerifiedLinkedSkillDirs(
  linkedProjects: readonly LinkedSkillProject[]
): Promise<string[]> {
  const dirs = new Set<string>()
  for (const project of linkedProjects) {
    const repoAbs = resolve(project.repoPath)
    const realRepoPath = await realpath(repoAbs).catch(() => null)
    if (!realRepoPath) {
      continue
    }
    for (const skill of project.skills) {
      if (!skill.skillFile || basename(skill.skillFile) !== 'SKILL.md') {
        continue
      }
      const rawAbs = resolve(skill.skillFile)
      let candidateFile = rawAbs
      if (!isDescendantOrEqual(candidateFile, realRepoPath) && isDescendantOrEqual(candidateFile, repoAbs)) {
        const rel = relative(repoAbs, candidateFile)
        candidateFile = rel ? resolve(realRepoPath, rel) : realRepoPath
      }
      if (!isDescendantOrEqual(candidateFile, realRepoPath)) {
        continue
      }
      const noSymlinks = await assertNoSymlinkBetween(realRepoPath, candidateFile)
        .then(() => true)
        .catch(() => false)
      if (!noSymlinks) {
        continue
      }
      const fileStat = await lstat(candidateFile).catch(() => null)
      if (!fileStat || fileStat.isSymbolicLink() || !fileStat.isFile()) {
        continue
      }
      const realSkillFile = await realpath(candidateFile).catch(() => null)
      if (!realSkillFile || basename(realSkillFile) !== 'SKILL.md') {
        continue
      }
      const realSkillDir = dirname(realSkillFile)
      if (!isDescendantOrEqual(realSkillDir, realRepoPath) || realSkillDir === realRepoPath) {
        continue
      }
      dirs.add(realSkillDir)
    }
  }
  return [...dirs]
}

function formatDirectSkillsSection(
  ownSkills: readonly DirectDiscoveredSkill[],
  sharedSkills: readonly DirectDiscoveredSkill[]
): string | null {
  if (ownSkills.length === 0 && sharedSkills.length === 0) {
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
  appendGroup('### Your Skills', ownSkills)
  appendGroup('### Shared Company Skills', sharedSkills)
  return lines.join('\n')
}

/** Discovers Bot Own Skills, Company Shared Skills, and Verified Linked Skill dirs for a Pelago Direct session. */
export async function discoverPelagoDirectSkills(input: {
  launchDirectory: string
  initialBot: (Pick<Bot, 'id' | 'paused'> & Partial<Pick<Bot, 'inheritSharedSkills'>>) | null
  linkedProjects: readonly LinkedSkillProject[]
  botsRoot?: string
}): Promise<{ skillsPrompt: string | null; readonlyAllowedDirs: string[] }> {
  const allowedDirSet = new Set<string>()
  let ownSkills: DirectDiscoveredSkill[] = []
  let sharedSkills: DirectDiscoveredSkill[] = []

  if (input.initialBot !== null) {
    const realLaunch = await realpath(input.launchDirectory).catch(() => null)
    if (realLaunch) {
      const ownSkillsPath = join(realLaunch, BOT_OWN_SKILLS_FOLDER)
      const ownStat = await lstat(ownSkillsPath).catch(() => null)
      if (ownStat && !ownStat.isSymbolicLink() && ownStat.isDirectory()) {
        const safeOwn = await assertNoSymlinkBetween(realLaunch, ownSkillsPath)
          .then(() => true)
          .catch(() => false)
        if (safeOwn) {
          const scannedOwn = await scanContainedSkillsDir(ownSkillsPath)
          if (scannedOwn) {
            ownSkills = scannedOwn.skills
            for (const dir of scannedOwn.skillDirs) {
              allowedDirSet.add(dir)
            }
          }
        }
      }
    }

    if (ztcBotSharedSkillsEnabled(input.initialBot)) {
      const resolvedBotsRoot = input.botsRoot ?? (hasAppEnvironment() ? botsRootFolder() : null)
      const realBotsRoot = resolvedBotsRoot
        ? await realpath(resolvedBotsRoot).catch(() => null)
        : null
      if (realBotsRoot) {
        const sharedDir = ztcSharedSkillsFolder(realBotsRoot)
        const sharedStat = await lstat(sharedDir).catch(() => null)
        if (sharedStat && !sharedStat.isSymbolicLink() && sharedStat.isDirectory()) {
          const safeShared = await assertNoSymlinkBetween(realBotsRoot, sharedDir)
            .then(() => true)
            .catch(() => false)
          if (safeShared) {
            const scannedShared = await scanContainedSkillsDir(sharedDir)
            if (scannedShared) {
              sharedSkills = scannedShared.skills
              for (const dir of scannedShared.skillDirs) {
                allowedDirSet.add(dir)
              }
            }
          }
        }
      }
    }
  }

  for (const linkedDir of await collectVerifiedLinkedSkillDirs(input.linkedProjects)) {
    allowedDirSet.add(linkedDir)
  }

  const directSection = formatDirectSkillsSection(ownSkills, sharedSkills)
  const linkedSection = linkedSkillsSection(input.linkedProjects, input.linkedProjects)
  const sections = [directSection, linkedSection].filter((part): part is string => Boolean(part))
  return {
    skillsPrompt: sections.length > 0 ? sections.join('\n\n') : null,
    readonlyAllowedDirs: [...allowedDirSet]
  }
}
