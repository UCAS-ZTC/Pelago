// Shared pure helpers and local/shared-pool file IO for creating local SKILL.md playbooks.
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { ownBotHost } from '@/lib/bot-hosts'
import { joinPath } from '@/lib/path'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'

const MAX_SKILL_SLUG_LENGTH = 64

export function toLocalSkillSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SKILL_SLUG_LENGTH)
}

function fnv1a32Hex(input: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/**
 * Resolves the folder slug from customSlug or skill name.
 * When a non-ASCII skill name (e.g. pure Chinese) produces an empty ASCII slug, generates a
 * deterministic `skill-<hash>` fallback so submission works smoothly in one click.
 */
export function deriveLocalSkillSlug(
  name: string,
  customSlug: string
): { slug: string; usedFallback: boolean } {
  if (customSlug.trim().length > 0) {
    return { slug: toLocalSkillSlug(customSlug), usedFallback: false }
  }
  const trimmedName = name.trim()
  if (!trimmedName) {
    return { slug: '', usedFallback: false }
  }
  const direct = toLocalSkillSlug(trimmedName)
  if (direct) {
    return { slug: direct, usedFallback: false }
  }
  if (/[\p{L}\p{N}]/u.test(trimmedName)) {
    return { slug: `skill-${fnv1a32Hex(trimmedName)}`, usedFallback: true }
  }
  return { slug: '', usedFallback: false }
}

export function buildLocalSkillMarkdown(input: {
  slug: string
  name: string
  description: string
  instructions: string
}): string {
  const safeName = (input.name.trim() || input.slug).replace(/[\r\n]+/g, ' ')
  const safeDesc = input.description.trim().replace(/[\r\n]+/g, ' ')
  const body =
    input.instructions.trim() ||
    `# ${safeName}\n\nDescribe when to activate this skill and the exact steps the agent should follow.\n`
  return [
    '---',
    `name: ${JSON.stringify(safeName)}`,
    `description: ${JSON.stringify(safeDesc || `Local Pelago skill for ${safeName}`)}`,
    '---',
    '',
    body,
    ''
  ].join('\n')
}

export function normalizeComparableDirPath(dirPath: string): string {
  return dirPath.trim().replace(/[\\/]+$/, '').replace(/\\/g, '/').toLowerCase()
}

export function pathEndsWithSegment(dirPath: string, segment: string): boolean {
  const normalized = dirPath.trim().replace(/[\\/]+$/, '')
  const parts = normalized.split(/[\\/]/).filter(Boolean)
  const last = parts.at(-1)
  return last !== undefined && last.toLowerCase() === segment.toLowerCase()
}

/** Resolves the target directory and SKILL.md path for a picked shared/custom folder, ensuring the slug subfolder is preserved. */
export function resolveSharedLocalSkillTarget(
  pickedDir: string,
  slug: string
): {
  skillDir: string
  skillFilePath: string
  needsSubdir: boolean
} {
  const alreadySlugDir = pathEndsWithSegment(pickedDir, slug)
  const skillDir = alreadySlugDir ? pickedDir : joinPath(pickedDir, slug)
  return {
    skillDir,
    skillFilePath: joinPath(skillDir, 'SKILL.md'),
    needsSubdir: !alreadySlugDir
  }
}

export async function openLocalSkillsFolder(folderPath: string): Promise<boolean> {
  const trimmed = folderPath.trim()
  if (!trimmed) {
    return false
  }
  try {
    if (window.api?.shell?.openInFileManager) {
      const result = await window.api.shell.openInFileManager(trimmed, LOCAL_EXECUTION_HOST_ID)
      if (result.ok) {
        return true
      }
    } else if (window.api?.shell?.openPath) {
      await window.api.shell.openPath(trimmed, LOCAL_EXECUTION_HOST_ID)
      return true
    }
    toast.error(
      translate(
        'pelago.skills.openFolderFailed',
        'Could not open the skills folder on this machine.'
      )
    )
    return false
  } catch (error: unknown) {
    toast.error(
      error instanceof Error
        ? error.message
        : translate(
            'pelago.skills.openFolderFailed',
            'Could not open the skills folder on this machine.'
          )
    )
    return false
  }
}

export async function ensureLocalDirectoryExists(dirPath: string): Promise<void> {
  try {
    await window.api.fs.createDir({ dirPath })
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase()
    if (!message.includes('exist')) {
      throw error
    }
  }
}

async function tryWriteViaSharedPoolRpc(slug: string, content: string): Promise<boolean> {
  if (typeof window.api?.runtime?.call !== 'function') {
    return false
  }
  try {
    const result = await callRuntimeRpc<{ filesApplied?: number }>(
      ownBotHost().target,
      'bots.shared.skills.import',
      {
        mode: 'replace',
        files: [{ skillName: slug, relativePath: 'SKILL.md', content }]
      }
    )
    return typeof result?.filesApplied === 'number' && result.filesApplied > 0
  } catch {
    return false
  }
}

export async function writeProjectLocalSkill(input: {
  repoPath: string
  slug: string
  content: string
}): Promise<{ skillFilePath: string; folderToReveal: string }> {
  const agentsDir = joinPath(input.repoPath, '.agents')
  const skillsRoot = joinPath(agentsDir, 'skills')
  const skillDir = joinPath(skillsRoot, input.slug)
  await ensureLocalDirectoryExists(agentsDir)
  await ensureLocalDirectoryExists(skillsRoot)
  await ensureLocalDirectoryExists(skillDir)
  const skillFilePath = joinPath(skillDir, 'SKILL.md')
  await window.api.fs.writeFile({ filePath: skillFilePath, content: input.content })
  return { skillFilePath, folderToReveal: skillDir }
}

/** Saves directly into `bots/_shared/skills/<slug>/SKILL.md` without an OS folder picker. */
export async function writeDirectSharedPoolSkill(input: {
  sharedSkillsDir: string
  slug: string
  content: string
}): Promise<{ skillFilePath: string; folderToReveal: string }> {
  const skillDir = joinPath(input.sharedSkillsDir, input.slug)
  const skillFilePath = joinPath(skillDir, 'SKILL.md')
  if (await tryWriteViaSharedPoolRpc(input.slug, input.content)) {
    return { skillFilePath, folderToReveal: skillDir }
  }
  await ensureLocalDirectoryExists(skillDir)
  await window.api.fs.writeFile({
    filePath: skillFilePath,
    content: input.content,
    access: { kind: 'user-file' }
  })
  return { skillFilePath, folderToReveal: skillDir }
}

export async function writeSharedOrCustomLocalSkill(input: {
  pickedDir: string
  sharedSkillsDir?: string | null
  slug: string
  content: string
}): Promise<{ skillFilePath: string; folderToReveal: string }> {
  const { skillDir, skillFilePath, needsSubdir } = resolveSharedLocalSkillTarget(
    input.pickedDir,
    input.slug
  )
  const isSharedRootPicked =
    Boolean(input.sharedSkillsDir) &&
    normalizeComparableDirPath(input.pickedDir) ===
      normalizeComparableDirPath(input.sharedSkillsDir!)
  const isSharedSubdirPicked =
    Boolean(input.sharedSkillsDir) &&
    normalizeComparableDirPath(skillDir) ===
      normalizeComparableDirPath(joinPath(input.sharedSkillsDir!, input.slug))

  // When creating inside bots/_shared/skills, prefer the host RPC which creates `<slug>/SKILL.md`
  // atomically without hitting project-root fs:createDir restrictions and syncs live bots immediately.
  if (needsSubdir && isSharedRootPicked) {
    if (await tryWriteViaSharedPoolRpc(input.slug, input.content)) {
      return { skillFilePath, folderToReveal: skillDir }
    }
  }

  if (needsSubdir) {
    try {
      await ensureLocalDirectoryExists(skillDir)
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase()
      if (msg.includes('outside allowed') || msg.includes('access denied')) {
        throw new Error(
          translate(
            'pelago.skills.createSubdirOutsideRootsError',
            'Could not create subfolder "{{slug}}" outside registered workspaces. Create the "{{slug}}" folder in the folder picker and select it, or choose the Pelago shared skills pool.',
            { slug: input.slug }
          )
        )
      }
      throw error
    }
  }

  await window.api.fs.writeFile({
    filePath: skillFilePath,
    content: input.content,
    access: { kind: 'user-file' }
  })

  if (!needsSubdir && isSharedSubdirPicked) {
    // Best-effort live bot sync when the user explicitly created and picked `<shared>/<slug>`.
    void tryWriteViaSharedPoolRpc(input.slug, input.content)
  }

  return { skillFilePath, folderToReveal: skillDir }
}
