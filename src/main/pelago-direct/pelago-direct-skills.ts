// Discovers Bot Own Skills, Company Shared Skills, and Verified Linked Project Skill dirs for Pelago Direct.
import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../shared/bot-types'
import { BOT_OWN_SKILLS_FOLDER } from '../../shared/bots/bot-package'
import {
  ztcBotSharedMemoryEnabled,
  ztcBotSharedSkillsEnabled
} from '../../shared/ztc-bots/ztc-shared-bot-contract'
import { botsRootFolder } from '../bots/bot-home'
import {
  ztcSharedBotsFolder,
  ztcSharedSkillsFolder
} from '../bots/ztc-shared/ztc-shared-bot-store'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { borrowSkillLine } from '../../shared/skills/company-skill-words'
import type { SplitSkills } from '../../shared/ztc-bots/pelago-skill-audience'
import { splitCompanySkills, type ListDepartments } from '../bots/ztc-shared/ztc-company-skills'
import {
  linkedSkillsSection,
  type LinkedSkillProject
} from '../native-chat/native-chat-skill-roots'
import { assertNoSymlinkBetween } from './pelago-direct-path-sandbox'
import {
  formatDirectSkillsSection,
  resolveSafeContainedSubdir,
  scanContainedSkillsDir,
  type DirectDiscoveredSkill
} from './pelago-direct-skills-scan'

export type { DirectDiscoveredSkill } from './pelago-direct-skills-scan'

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

const COMPANY_SKILL_SEARCH = '`shared_memory_read` (`scope: "company"`, `query`)'

const ENGINEERING_SKILL_SUBDIRS = [join('.agents', 'skills'), join('.claude', 'skills')] as const

/** Discovers Bot Own Skills, Shared Skills/Memory, Workspace Skills (Engineering Mode), and Linked Skills. */
export async function discoverPelagoDirectSkills(input: {
  launchDirectory: string
  initialBot:
    | (Pick<Bot, 'id' | 'paused'> &
        Partial<Pick<Bot, 'inheritSharedSkills' | 'inheritSharedMemory' | 'org'>>)
    | null
  linkedProjects: readonly LinkedSkillProject[]
  /** Which company skills are meant for the employee depends on its departments. */
  listDepartments?: ListDepartments
  botsRoot?: string
  homeDir?: string | null
}): Promise<{
  skillsPrompt: string | null
  readonlyAllowedDirs: string[]
  /** Every skill the employee may use: its own and all of the company's, borrowed ones too. */
  skills: DirectDiscoveredSkill[]
}> {
  const allowedDirSet = new Set<string>()
  let ownSkills: DirectDiscoveredSkill[] = []
  let sharedSkills: SplitSkills<DirectDiscoveredSkill> = { near: [], company: [], others: [] }
  let globalSkills: DirectDiscoveredSkill[] = []
  const realLaunch = await realpath(input.launchDirectory).catch(() => null)
  const resolvedBotsRoot = input.botsRoot ?? (hasAppEnvironment() ? botsRootFolder() : null)
  const realBotsRoot = resolvedBotsRoot
    ? await realpath(resolvedBotsRoot).catch(() => null)
    : null
  const resolvedHomeDir =
    input.homeDir !== undefined
      ? input.homeDir
      : input.botsRoot === undefined && hasAppEnvironment()
        ? getAppEnvironment().getPath('home')
        : null
  const realHomeDir = resolvedHomeDir ? await realpath(resolvedHomeDir).catch(() => null) : null

  const scanSharedSkills = async (): Promise<void> => {
    if (!realBotsRoot) {
      return
    }
    const sharedDir = await resolveSafeContainedSubdir(realBotsRoot, ztcSharedSkillsFolder(realBotsRoot))
    if (!sharedDir) {
      return
    }
    const scannedShared = await scanContainedSkillsDir(sharedDir)
    if (scannedShared) {
      // All of them may be read: a skill is no right, and one meant for somebody else may be borrowed.
      sharedSkills = input.initialBot
        ? await splitCompanySkills(
            input.initialBot,
            scannedShared.skills,
            (skill) => basename(dirname(skill.skillFile)),
            // Unread, they leave it what its own department has: better than a turn without any list.
            async () => (await input.listDepartments?.().catch(() => [])) ?? [],
            realBotsRoot
          )
        : { near: [], company: scannedShared.skills, others: [] }
      for (const dir of scannedShared.skillDirs) {
        allowedDirSet.add(dir)
      }
    }
  }

  if (input.initialBot !== null) {
    if (realLaunch) {
      const ownDir = await resolveSafeContainedSubdir(realLaunch, join(realLaunch, BOT_OWN_SKILLS_FOLDER))
      if (ownDir) {
        const scannedOwn = await scanContainedSkillsDir(ownDir)
        if (scannedOwn) {
          ownSkills = scannedOwn.skills
          for (const dir of scannedOwn.skillDirs) {
            allowedDirSet.add(dir)
          }
        }
      }
    }

    if (ztcBotSharedSkillsEnabled(input.initialBot)) {
      await scanSharedSkills()
    }

    // Grant canonicalized, non-symlink read-only access to `_shared/memory/` when the bot inherits shared memory.
    if (realBotsRoot && ztcBotSharedMemoryEnabled(input.initialBot)) {
      const sharedMemoryDir = await resolveSafeContainedSubdir(
        realBotsRoot,
        join(ztcSharedBotsFolder(realBotsRoot), 'memory')
      )
      if (sharedMemoryDir) {
        allowedDirSet.add(sharedMemoryDir)
      }
    }
  } else {
    // Engineering Mode: discover workspace-local `.agents/skills` & `.claude/skills`, plus company `_shared/skills`.
    if (realLaunch) {
      const seenNames = new Set<string>()
      const workspaceSkills: DirectDiscoveredSkill[] = []
      for (const relSub of ENGINEERING_SKILL_SUBDIRS) {
        const subDir = await resolveSafeContainedSubdir(realLaunch, join(realLaunch, relSub))
        if (!subDir) {
          continue
        }
        const scanned = await scanContainedSkillsDir(subDir)
        if (!scanned) {
          continue
        }
        for (const dir of scanned.skillDirs) {
          allowedDirSet.add(dir)
        }
        for (const skill of scanned.skills) {
          const key = skill.name.toLowerCase()
          if (!seenNames.has(key)) {
            seenNames.add(key)
            workspaceSkills.push(skill)
          }
        }
      }
      workspaceSkills.sort((a, b) => a.name.localeCompare(b.name))
      ownSkills = workspaceSkills
    }
    await scanSharedSkills()
    // Engineering Mode (owner only, never bots): also discover user-managed global skills (`~/.agents/skills`, `~/.claude/skills`).
    if (realHomeDir && realHomeDir !== realLaunch) {
      const seenGlobal = new Set<string>([
        ...ownSkills.map((s) => s.name.toLowerCase()),
        ...sharedSkills.company.map((s) => s.name.toLowerCase())
      ])
      const discoveredGlobal: DirectDiscoveredSkill[] = []
      for (const relSub of ENGINEERING_SKILL_SUBDIRS) {
        const subDir = await resolveSafeContainedSubdir(realHomeDir, join(realHomeDir, relSub))
        if (!subDir) {
          continue
        }
        const scanned = await scanContainedSkillsDir(subDir)
        if (!scanned) {
          continue
        }
        for (const dir of scanned.skillDirs) {
          allowedDirSet.add(dir)
        }
        for (const skill of scanned.skills) {
          const key = skill.name.toLowerCase()
          if (!seenGlobal.has(key)) {
            seenGlobal.add(key)
            discoveredGlobal.push(skill)
          }
        }
      }
      discoveredGlobal.sort((a, b) => a.name.localeCompare(b.name))
      globalSkills = discoveredGlobal
    }
  }

  for (const linkedDir of await collectVerifiedLinkedSkillDirs(input.linkedProjects)) {
    allowedDirSet.add(linkedDir)
  }

  const directSection = formatDirectSkillsSection([
    {
      heading: input.initialBot === null ? '### Workspace Skills' : '### Your Skills',
      skills: ownSkills,
      isOwn: true
    },
    { heading: '### Company Skills Meant for You', skills: sharedSkills.near, isOwn: true },
    {
      heading: '### Shared Company Skills',
      skills: sharedSkills.company,
      ...(input.initialBot ? { lookUp: `${COMPANY_SKILL_SEARCH} tells what it does` } : {})
    },
    { heading: '### User Global Skills', skills: globalSkills }
  ])
  const borrowSection =
    sharedSkills.others.length > 0
      ? borrowSkillLine(sharedSkills.others.length, COMPANY_SKILL_SEARCH)
      : null
  const linkedSection = linkedSkillsSection(input.linkedProjects, input.linkedProjects)
  const sections = [directSection, borrowSection, linkedSection].filter((part): part is string => Boolean(part))
  return {
    skillsPrompt: sections.length > 0 ? sections.join('\n\n') : null,
    readonlyAllowedDirs: [...allowedDirSet],
    skills: [...ownSkills, ...sharedSkills.near, ...sharedSkills.company, ...sharedSkills.others]
  }
}
