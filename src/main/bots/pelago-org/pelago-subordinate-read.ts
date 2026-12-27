// Direct hierarchical read of subordinate profile, SOUL.md, scrubbed private MEMORY & private skills.
import { lstat, readdir } from 'node:fs/promises'
import type { Bot } from '../../../shared/bot-types'
import { soulSpecialty } from '../../../shared/bot-roster'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import { isOrgAncestor, normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import {
  PELAGO_SUBORDINATE_SLUG_RE,
  type PelagoSubordinateInspectResult,
  type PelagoSubordinateInspectSkillSummary
} from '../../../shared/ztc-bots/pelago-subordinate-rw-contract'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { botHomeFolder } from '../bot-home'
import { collectAllPelagoCredentialVaultSecrets } from '../pelago-vault/pelago-credential-vault-store'
import {
  readBotHomeRegularFileSafe,
  resolveSafePathUnderHome,
  sha256Utf8,
  validateSubordinateSlug
} from './pelago-subordinate-fs-safe'

export { readBotHomeRegularFileSafe, sha256Utf8, validateSubordinateSlug }

/** Strict org-hierarchy read check: owner -> any bot; chief -> any subordinate; lead -> subtree only. */
export function assertCanReadSubordinate(input: {
  isOwnerCaller: boolean
  callerBot: Bot | null
  targetBot: Bot
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  policy: PelagoGovernancePolicy
}): void {
  if (input.isOwnerCaller) {
    return
  }
  const caller = input.callerBot
  if (!caller) {
    throw new InvalidArgumentError(
      'Access denied: inspecting another employee requires owner or authorized manager identity.'
    )
  }
  const auth = effectiveBotAuthority(caller, input.policy)
  const isSelf = caller.id === input.targetBot.id
  const isSubordinate = isOrgAncestor(input.bots, caller.id, input.targetBot.id, input.departments)
  if (isSelf || !auth.manageSubordinates || (!isSubordinate && auth.role !== 'chief')) {
    throw new InvalidArgumentError(
      `Access denied: ${caller.name} may only inspect subordinates inside its reporting tree.`
    )
  }
}

function parseSkillFrontmatterSummary(
  slug: string,
  rawText: string
): { name: string; description: string | null } {
  const normalized = rawText.replace(/\r\n/g, '\n')
  if (!normalized.startsWith('---\n')) {
    return { name: slug, description: null }
  }
  const end = normalized.indexOf('\n---', 4)
  if (end === -1) {
    return { name: slug, description: null }
  }
  let name = slug
  let description: string | null = null
  for (const line of normalized.slice(4, end).split('\n')) {
    const idx = line.indexOf(':')
    if (idx <= 0) {
      continue
    }
    const key = line.slice(0, idx).trim().toLowerCase()
    const val = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '')
    if (key === 'name' && val) {
      name = val
    } else if (key === 'description' && val) {
      description = val
    }
  }
  return { name, description }
}

async function listSubordinateMemoryTopicsSafe(homeDir: string): Promise<string[]> {
  const resolved = await resolveSafePathUnderHome(homeDir, ['memory'])
  if (!resolved) {
    return []
  }
  const st = await lstat(resolved.targetPath).catch(() => null)
  if (!st || st.isSymbolicLink() || !st.isDirectory()) {
    return []
  }
  const entries = await readdir(resolved.targetPath, { withFileTypes: true }).catch(() => [])
  return entries
    .filter((entry) => entry.isFile() && !entry.isSymbolicLink() && entry.name.endsWith('.md'))
    .map((entry) => entry.name.slice(0, -3))
    .filter((slug) => PELAGO_SUBORDINATE_SLUG_RE.test(slug))
    .sort()
}

async function listSubordinatePrivateSkillsSafe(
  homeDir: string,
  scrub: (s: string) => string
): Promise<PelagoSubordinateInspectSkillSummary[]> {
  const resolved = await resolveSafePathUnderHome(homeDir, ['skills'])
  if (!resolved) {
    return []
  }
  const st = await lstat(resolved.targetPath).catch(() => null)
  if (!st || st.isSymbolicLink() || !st.isDirectory()) {
    return []
  }
  const entries = await readdir(resolved.targetPath, { withFileTypes: true }).catch(() => [])
  const list: PelagoSubordinateInspectSkillSummary[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink() || !PELAGO_SUBORDINATE_SLUG_RE.test(entry.name)) {
      continue
    }
    const skillFile = await readBotHomeRegularFileSafe(homeDir, ['skills', entry.name, 'SKILL.md'])
      .catch(() => null)
    if (!skillFile?.exists) {
      continue
    }
    const parsed = parseSkillFrontmatterSummary(entry.name, skillFile.text)
    list.push({
      slug: entry.name,
      name: scrub(parsed.name),
      description: parsed.description ? scrub(parsed.description) : null
    })
  }
  return list.sort((a, b) => a.slug.localeCompare(b.slug))
}

/** Reads a subordinate bot's profile, SOUL.md, and optional scrubbed private MEMORY / skills. */
export async function inspectSubordinateBot(input: {
  targetBot: Bot
  includeMemory?: boolean
  includeSkills?: boolean
  skillName?: string
  topicName?: string
  botsRoot?: string
  vaultSecrets?: readonly string[]
}): Promise<PelagoSubordinateInspectResult> {
  const { targetBot } = input
  const home = botHomeFolder(targetBot, input.botsRoot)
  const secrets =
    input.vaultSecrets ?? (await collectAllPelagoCredentialVaultSecrets().catch(() => []))
  const scrub = (raw: string) => scrubDirectToolText(raw, secrets)

  const soulFile = await readBotHomeRegularFileSafe(home, ['SOUL.md'])
  const scrubbedSoul = scrub(soulFile.text)
  const rawStoredDesc = targetBot.description?.trim() ?? ''
  const scrubbedStoredDesc = rawStoredDesc ? scrub(rawStoredDesc) : null
  const org = normalizeBotOrg(targetBot)

  const result: PelagoSubordinateInspectResult = {
    profile: {
      id: targetBot.id,
      name: targetBot.name,
      description: scrubbedStoredDesc ?? soulSpecialty(scrubbedSoul) ?? null,
      storedDescription: scrubbedStoredDesc,
      descriptionSha256: sha256Utf8(rawStoredDesc),
      agent: targetBot.agent,
      paused: Boolean(targetBot.paused),
      org: {
        role: org.role,
        title: org.title,
        level: org.level,
        department: org.department,
        departmentId: org.departmentId,
        managerBotId: org.managerBotId
      },
      inheritSharedSoul: targetBot.inheritSharedSoul ?? true,
      inheritSharedMemory: targetBot.inheritSharedMemory ?? true,
      inheritSharedSkills: targetBot.inheritSharedSkills ?? true
    },
    soul: scrubbedSoul,
    soulSha256: soulFile.sha256
  }

  if (input.includeMemory || input.topicName) {
    const [memFile, topics] = await Promise.all([
      readBotHomeRegularFileSafe(home, ['MEMORY.md']),
      listSubordinateMemoryTopicsSafe(home)
    ])
    result.memory = scrub(memFile.text)
    result.memorySha256 = memFile.sha256
    result.memoryTopics = topics
    if (input.topicName) {
      const slug = validateSubordinateSlug(input.topicName, 'topic')
      const topicFile = await readBotHomeRegularFileSafe(home, ['memory', `${slug}.md`])
      result.topic = {
        name: slug,
        exists: topicFile.exists,
        content: scrub(topicFile.text),
        sha256: topicFile.sha256
      }
    }
  }

  if (input.includeSkills || input.skillName) {
    result.skills = await listSubordinatePrivateSkillsSafe(home, scrub)
    if (input.skillName) {
      const slug = validateSubordinateSlug(input.skillName, 'skill')
      const skillFile = await readBotHomeRegularFileSafe(home, ['skills', slug, 'SKILL.md'])
      result.skill = {
        slug,
        exists: skillFile.exists,
        content: scrub(skillFile.text),
        sha256: skillFile.sha256
      }
    }
  }

  return result
}
