// Shared skills pool (~/.orca/bots/_shared/skills) discovery, containment check, and per-bot symlinking.
import { lstat, mkdir, readdir, readlink, realpath, symlink, unlink } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { BOT_AGENT_SKILLS_FOLDERS } from '../../../shared/bots/bot-package'
import type { ZtcSharedSkillSummary } from '../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { realFolderUnderRoot } from '../../filesystem/real-folder-under-root'
import { botsRootFolder } from '../bot-home'
import { admittedSkill } from '../bot-skill-projects'
import { ztcSharedSkillsFolder } from './ztc-shared-bot-store'

const SHARED_SKILL_LINK_PREFIX = 'ztc-shared-'

const TARGET_AGENT_SKILL_FOLDERS = [
  BOT_AGENT_SKILLS_FOLDERS.claude,
  BOT_AGENT_SKILLS_FOLDERS.agents
] as const

function normalizePathForCompare(rawPath: string): string {
  const stripped =
    process.platform === 'win32' ? rawPath.replace(/^\\\\\?\\/, '').replace(/[\\/]+$/, '') : rawPath
  const resolved = resolve(stripped)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function isWithinNormalizedDir(candidate: string, parent: string): boolean {
  const normCandidate = normalizePathForCompare(candidate)
  const normParent = normalizePathForCompare(parent)
  if (normCandidate === normParent) {
    return true
  }
  const prefix = normParent.endsWith(sep) ? normParent : `${normParent}${sep}`
  return normCandidate.startsWith(prefix)
}

/** True when `folder` resolves inside `~/.orca/bots/_shared/skills`, so bot-own scans skip shared links. */
export async function isInsideZtcSharedSkillsDir(
  folder: string,
  botsRoot: string = botsRootFolder()
): Promise<boolean> {
  const sharedDir = ztcSharedSkillsFolder(botsRoot)
  const realShared = await realpath(sharedDir).catch(() => sharedDir)
  const realCandidate = await realpath(folder).catch(() => folder)
  return (
    isWithinNormalizedDir(realCandidate, realShared) ||
    isWithinNormalizedDir(realCandidate, sharedDir)
  )
}

/** Lists valid skills installed in ~/.orca/bots/_shared/skills/<name>/SKILL.md. */
export async function listZtcSharedSkills(
  botsRoot: string = botsRootFolder()
): Promise<(ZtcSharedSkillSummary & { entry: string })[]> {
  const skillsDir = ztcSharedSkillsFolder(botsRoot)
  const entries = await readdir(skillsDir, { withFileTypes: true }).catch(() => [])
  const found = await Promise.all(
    entries
      .filter(
        (entry) => (entry.isDirectory() || entry.isSymbolicLink()) && !entry.name.startsWith('.')
      )
      .map(async (entry) => {
        const skill = await admittedSkill(join(skillsDir, entry.name, 'SKILL.md'))
        return skill
          ? [
              {
                name: skill.name,
                description: skill.description,
                folder: skill.folder,
                entry: entry.name
              }
            ]
          : []
      })
  )
  return found.flat().sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * Links ~/.orca/bots/_shared/skills/<entry> into a bot's .claude/skills and .agents/skills folders
 * (using prefix `ztc-shared-` to avoid shadowing bot-own skills) and removes stale links when a
 * shared skill is deleted or the bot opts out.
 */
export async function syncZtcSharedSkillsForBot(
  botHome: string,
  enabled: boolean,
  botsRoot: string = botsRootFolder(),
  /** The entries meant for this bot; absent: all. Each turn starts by leaving just those (`linkCompanySkills`). */
  meantFor?: ReadonlySet<string>
): Promise<void> {
  const realHome = await realpath(botHome).catch(() => null)
  if (!realHome) {
    return
  }
  const sharedDir = ztcSharedSkillsFolder(botsRoot)
  const realSharedDir = await realpath(sharedDir).catch(() => sharedDir)
  const sharedSkills = (enabled ? await listZtcSharedSkills(botsRoot) : []).filter(
    (skill) => meantFor?.has(skill.entry) ?? true
  )
  const wantedLinks = new Map(
    sharedSkills.map((skill) => [`${SHARED_SKILL_LINK_PREFIX}${skill.entry}`, skill.folder])
  )

  for (const relFolder of TARGET_AGENT_SKILL_FOLDERS) {
    const segments = relFolder.split('/')
    const state = await realFolderUnderRoot(botHome, realHome, segments)
    if (state === 'other') {
      continue
    }
    const targetDir = join(realHome, ...segments)
    if (state === 'missing') {
      if (wantedLinks.size === 0) {
        continue
      }
      await mkdir(targetDir, { recursive: true })
    }
    const existing = await readdir(targetDir, { withFileTypes: true }).catch(() => [])
    for (const item of existing) {
      if (!item.name.startsWith(SHARED_SKILL_LINK_PREFIX)) {
        continue
      }
      const fullPath = join(targetDir, item.name)
      const stat = await lstat(fullPath).catch(() => null)
      if (!stat?.isSymbolicLink()) {
        continue
      }
      const desiredTarget = wantedLinks.get(item.name)
      const linkTarget = await readlink(fullPath).catch(() => null)
      const resolvedLink = linkTarget ? resolve(targetDir, linkTarget) : null
      const realLink = resolvedLink ? await realpath(resolvedLink).catch(() => resolvedLink) : null
      const pointsToShared =
        resolvedLink !== null &&
        (isWithinNormalizedDir(resolvedLink, sharedDir) ||
          isWithinNormalizedDir(resolvedLink, realSharedDir) ||
          (realLink !== null && isWithinNormalizedDir(realLink, realSharedDir)))
      if (
        !desiredTarget ||
        (pointsToShared &&
          normalizePathForCompare(realLink ?? resolvedLink) !==
            normalizePathForCompare(desiredTarget))
      ) {
        await unlink(fullPath).catch(() => {})
      }
    }
    for (const [linkName, skillFolder] of wantedLinks) {
      await symlink(
        skillFolder,
        join(targetDir, linkName),
        process.platform === 'win32' ? 'junction' : 'dir'
      ).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') {
          console.warn('[bots] shared skill link failed', relFolder, linkName, error.code)
        }
      })
    }
  }
}
