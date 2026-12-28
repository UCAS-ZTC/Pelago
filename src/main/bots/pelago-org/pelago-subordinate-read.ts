// Direct hierarchical read of subordinate profile, SOUL.md, scrubbed private MEMORY & private skills.
import { lstat, readdir } from 'node:fs/promises'
import type { Bot } from '../../../shared/bot-types'
import { soulSpecialty } from '../../../shared/bot-roster'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { resolveEffectiveManager } from '../../../shared/ztc-bots/pelago-department-manager-resolution'
import { effectiveBotAuthority } from '../../../shared/ztc-bots/pelago-org-authority'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import { findChiefBot, isOrgAncestor, normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import {
  PELAGO_SUBORDINATE_SLUG_RE,
  type PelagoDescriptionSource,
  type PelagoEffectiveManagerAssignment,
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

/** Unified effective roster description: explicit stored description, else SOUL.md first paragraph. */
export function resolveEffectiveBotDescription(
  targetBot: Pick<Bot, 'description'>,
  soulText: string | null
): string {
  return (targetBot.description?.trim() || soulSpecialty(soulText) || '').trim()
}

/** Strict org-hierarchy read check: owner -> any bot; self -> own profile; chief -> any subordinate; lead -> subtree only. */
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
  if (caller.id === input.targetBot.id) {
    return
  }
  const auth = effectiveBotAuthority(caller, input.policy)
  const isSubordinate = isOrgAncestor(input.bots, caller.id, input.targetBot.id, input.departments)
  if (!auth.manageSubordinates || (!isSubordinate && auth.role !== 'chief')) {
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

function resolveInspectEffectiveManager(
  targetBot: Bot,
  bots: readonly Bot[] | undefined,
  departments: readonly PelagoDepartmentRecord[]
): {
  effectiveManagerBotId: string | null
  effectiveManagerName: string | null
  managerAssignment: PelagoEffectiveManagerAssignment
} {
  const org = normalizeBotOrg(targetBot)
  if (org.role === 'chief') {
    return { effectiveManagerBotId: null, effectiveManagerName: null, managerAssignment: 'owner' }
  }
  if (!bots) {
    return org.managerBotId
      ? {
          effectiveManagerBotId: org.managerBotId,
          effectiveManagerName: null,
          managerAssignment: 'explicit'
        }
      : { effectiveManagerBotId: null, effectiveManagerName: null, managerAssignment: 'owner' }
  }
  const byId = new Map(bots.map((entry) => [entry.id, entry]))
  const resolved = resolveEffectiveManager(targetBot, bots, departments)
  if (resolved.managerBotId) {
    const mgr = byId.get(resolved.managerBotId)
    const managerAssignment: PelagoEffectiveManagerAssignment =
      resolved.source === 'explicit'
        ? 'explicit'
        : resolved.source === 'chief_fallback'
          ? 'default_chief'
          : 'department_head'
    return {
      effectiveManagerBotId: resolved.managerBotId,
      effectiveManagerName: mgr?.name ?? null,
      managerAssignment
    }
  }
  const chief = findChiefBot(bots, { activeOnly: true }) ?? findChiefBot(bots)
  if (chief && chief.id !== targetBot.id) {
    return {
      effectiveManagerBotId: chief.id,
      effectiveManagerName: chief.name,
      managerAssignment: 'default_chief'
    }
  }
  return { effectiveManagerBotId: null, effectiveManagerName: null, managerAssignment: 'owner' }
}

/** Reads a subordinate (or self) bot's profile, SOUL.md, and optional scrubbed private MEMORY / skills. */
export async function inspectSubordinateBot(input: {
  targetBot: Bot
  bots?: readonly Bot[]
  departments?: readonly PelagoDepartmentRecord[]
  includeMemory?: boolean
  includeSkills?: boolean
  skillName?: string
  topicName?: string
  botsRoot?: string
  vaultSecrets?: readonly string[]
}): Promise<PelagoSubordinateInspectResult> {
  const { targetBot } = input
  const departments = input.departments ?? []
  const home = botHomeFolder(targetBot, input.botsRoot)
  const secrets =
    input.vaultSecrets ?? (await collectAllPelagoCredentialVaultSecrets().catch(() => []))
  const scrub = (raw: string) => scrubDirectToolText(raw, secrets)

  const soulFile = await readBotHomeRegularFileSafe(home, ['SOUL.md'])
  const scrubbedSoul = scrub(soulFile.text)
  const rawStoredDesc = targetBot.description?.trim() ?? ''
  const rawEffectiveDesc = resolveEffectiveBotDescription(targetBot, soulFile.text)
  const scrubbedStoredDesc = rawStoredDesc ? scrub(rawStoredDesc) : null
  const descriptionSource: PelagoDescriptionSource = rawStoredDesc
    ? 'stored'
    : rawEffectiveDesc
      ? 'soul_derived'
      : 'none'
  const org = normalizeBotOrg(targetBot)
  const effectiveMgr = resolveInspectEffectiveManager(targetBot, input.bots, departments)
  const departmentName =
    org.department ??
    (org.departmentId
      ? (departments.find((entry) => entry.deptId === org.departmentId)?.name ?? null)
      : null)

  const result: PelagoSubordinateInspectResult = {
    profile: {
      id: targetBot.id,
      name: targetBot.name,
      description: scrubbedStoredDesc ?? soulSpecialty(scrubbedSoul) ?? null,
      storedDescription: scrubbedStoredDesc,
      descriptionSource,
      descriptionSha256: sha256Utf8(rawEffectiveDesc),
      agent: targetBot.agent,
      paused: Boolean(targetBot.paused),
      org: {
        role: org.role,
        title: org.title,
        level: org.level,
        department: departmentName,
        departmentId: org.departmentId,
        managerBotId: org.managerBotId,
        effectiveManagerBotId: effectiveMgr.effectiveManagerBotId,
        effectiveManagerName: effectiveMgr.effectiveManagerName,
        managerAssignment: effectiveMgr.managerAssignment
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
