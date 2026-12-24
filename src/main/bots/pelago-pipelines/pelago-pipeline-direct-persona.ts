// Bounded, symlink-safe, O_NOFOLLOW, secret-scrubbed employee persona builder for `direct_http` SOP Pipeline steps.
import { constants as fsConstants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { isValidPelagoDepartmentId } from '../../../shared/ztc-bots/pelago-department-schema'
import { ancestorDepartmentsOf } from '../../../shared/ztc-bots/pelago-department-tree'
import { deduplicateOrgLabels } from '../../../shared/ztc-bots/pelago-org-terminology'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  ZTC_SHARED_FOLDER_NAME,
  ztcBotSharedMemoryEnabled,
  ztcBotSharedSoulEnabled
} from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { botsRootFolder, localBotHomeFilesystem, type BotHomeFilesystem } from '../bot-home'
import { PELAGO_DEPARTMENTS_FOLDER } from '../pelago-org/pelago-department-memory'
import {
  hasMeaningfulSharedMemory,
  hasMeaningfulSharedSoul
} from '../ztc-shared/ztc-shared-topics-preamble'
import { isUntrustedEventPipelineRun } from './pelago-pipeline-signals'

const MAX_READ_BYTES = 48 * 1024
const MAX_TOTAL_PERSONA_CHARS = 8_500
const MAX_EMPLOYEE_SOUL_CHARS = 2_500
const MAX_SHARED_SOUL_CHARS = 1_800
const MAX_DEPT_CHARTER_CHARS = 1_500
const MAX_DEPT_MEMORY_CHARS = 1_800
const MAX_EMPLOYEE_MEMORY_CHARS = 1_200
const MAX_SHARED_MEMORY_CHARS = 1_000
const INVISIBLE_BIDI_RE = /[\u200b-\u200f\u2028\u2029\u202a-\u202e\u2060-\u206f\ufeff]/g

function clipAndScrub(raw: string, maxChars: number, vaultSecrets: readonly string[]): string {
  const cleaned = scrubDirectToolText(raw, vaultSecrets).replace(INVISIBLE_BIDI_RE, '').trim()
  if (!cleaned) {
    return ''
  }
  return cleaned.length > maxChars ? `${cleaned.slice(0, maxChars)}\n...(truncated)` : cleaned
}

function isInsideRoot(rootReal: string, candidate: string): boolean {
  const a = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal
  const b = process.platform === 'win32' ? candidate.toLowerCase() : candidate
  if (a === b) {
    return true
  }
  return b.startsWith(a.endsWith(sep) ? a : `${a}${sep}`)
}

/** Walks every segment from `realpath(botsRoot)` rejecting symlinks/junctions, opens with `O_NOFOLLOW`, checks `fh.stat().isFile()`, and caps bytes. */
async function readSafeMarkdownUnderBotsRoot(
  botsRoot: string,
  segments: readonly string[],
  customFs?: Pick<BotHomeFilesystem, 'readText'>
): Promise<string> {
  if (segments.length === 0 || segments.some((s) => !s || s === '.' || s === '..' || s.includes('/') || s.includes('\\'))) {
    return ''
  }
  if (customFs && customFs !== localBotHomeFilesystem) {
    const raw = (await customFs.readText(join(botsRoot, ...segments)).catch(() => '')) ?? ''
    return raw.slice(0, MAX_READ_BYTES)
  }
  try {
    const rootReal = resolve(await realpath(windowsFsPath(botsRoot)))
    let cur = rootReal
    for (let i = 0; i < segments.length - 1; i += 1) {
      const next = join(cur, segments[i]!)
      const st = await lstat(windowsFsPath(next))
      if (st.isSymbolicLink() || !st.isDirectory()) {
        return ''
      }
      const nextReal = resolve(await realpath(windowsFsPath(next)))
      if (!isInsideRoot(rootReal, nextReal)) {
        return ''
      }
      cur = nextReal
    }
    const leaf = join(cur, segments.at(-1)!)
    const leafPre = await lstat(windowsFsPath(leaf))
    if (leafPre.isSymbolicLink() || !leafPre.isFile()) {
      return ''
    }
    let flags = fsConstants.O_RDONLY
    if (typeof fsConstants.O_NOFOLLOW === 'number') {
      flags |= fsConstants.O_NOFOLLOW
    }
    const fh = await open(windowsFsPath(leaf), flags)
    try {
      const fdStat = await fh.stat()
      if (!fdStat.isFile()) {
        return ''
      }
      const cap = Math.min(fdStat.size, MAX_READ_BYTES)
      if (cap <= 0) {
        return ''
      }
      const buf = Buffer.allocUnsafe(cap)
      const { bytesRead } = await fh.read(buf, 0, cap, 0)
      return buf.subarray(0, bytesRead).toString('utf8')
    } finally {
      await fh.close().catch(() => undefined)
    }
  } catch {
    return ''
  }
}

/** True ONLY when a `direct_http` step is allowed to inherit employee soul, company charter, and department/working memory. */
export function shouldInjectDirectPipelinePersona(
  run: Pick<PelagoPipelineRun, 'provenance' | 'actsForOwner' | 'triggerKind' | 'cursor' | 'initiatedByBotId'>,
  node: Pick<PelagoPipelineAgentStepNode, 'personaMode'>
): boolean {
  if (node.personaMode === 'stateless') {
    return false
  }
  if (run.provenance !== 'owner' || !run.actsForOwner || run.triggerKind === 'a2a') {
    return false
  }
  if (isUntrustedEventPipelineRun(run as PelagoPipelineRun)) {
    return false
  }
  return true
}

/** Builds the `system` prompt array for a `direct_http` pipeline step with symlink-safe bounded reads. */
export async function buildPelagoPipelineDirectSystemPrompt(args: {
  run: Pick<PelagoPipelineRun, 'provenance' | 'actsForOwner' | 'triggerKind' | 'cursor' | 'initiatedByBotId'>
  node: Pick<PelagoPipelineAgentStepNode, 'personaMode' | 'outputMode' | 'title'>
  bot: Bot
  departments?: readonly PelagoDepartmentRecord[]
  vaultSecrets?: readonly string[]
  contextWindowTokens?: number
  fs?: Pick<BotHomeFilesystem, 'readText'>
  botsRoot?: string
}): Promise<string[]> {
  const { run, node, bot } = args
  const jsonHint =
    node.outputMode === 'json'
      ? ' Respond with a valid JSON object (or an ```orca-result JSON fence).'
      : ''
  const baseLine = `You are ${inlineUntrusted(bot.name)}. You are executing a single-turn direct synthesis step with NO shell, file, or external tool access. Output the complete, ready-to-use final deliverable directly in this single reply — never write a preamble promising to inspect files, run commands, or answer later.${jsonHint}`

  if (!shouldInjectDirectPipelinePersona(run, node)) {
    return [baseLine]
  }

  const botsRoot = args.botsRoot ?? botsRootFolder()
  const vaultSecrets = args.vaultSecrets ?? []
  const departments = args.departments ?? []
  const org = normalizeBotOrg(bot)
  const deptById = new Map(departments.map((d) => [d.deptId, d]))
  const selfDept =
    (org.departmentId ? deptById.get(org.departmentId) : undefined) ??
    departments.find((d) => d.headBotId === bot.id)
  const deptPath = selfDept
    ? [...ancestorDepartmentsOf(departments, selfDept.deptId).toReversed(), selfDept]
        .map((d) => d.name)
        .join(' / ')
    : (org.department ?? null)

  const inheritSharedSoul = ztcBotSharedSoulEnabled(bot)
  const inheritSharedMemory = ztcBotSharedMemoryEnabled(bot)
  const validDeptId = selfDept && isValidPelagoDepartmentId(selfDept.deptId) ? selfDept.deptId : null

  const [ownSoulRaw, ownMemoryRaw, sharedSoulRaw, sharedMemoryRaw, deptMemoryRaw] = await Promise.all([
    readSafeMarkdownUnderBotsRoot(botsRoot, [bot.folder, 'SOUL.md'], args.fs),
    readSafeMarkdownUnderBotsRoot(botsRoot, [bot.folder, 'MEMORY.md'], args.fs),
    inheritSharedSoul
      ? readSafeMarkdownUnderBotsRoot(botsRoot, [ZTC_SHARED_FOLDER_NAME, 'SOUL.md'], args.fs)
      : Promise.resolve(''),
    inheritSharedMemory
      ? readSafeMarkdownUnderBotsRoot(botsRoot, [ZTC_SHARED_FOLDER_NAME, 'MEMORY.md'], args.fs)
      : Promise.resolve(''),
    validDeptId
      ? readSafeMarkdownUnderBotsRoot(botsRoot, [PELAGO_DEPARTMENTS_FOLDER, validDeptId, 'MEMORY.md'], args.fs)
      : Promise.resolve('')
  ])

  const roleLabels = deduplicateOrgLabels(
    [org.title, org.role, org.level, deptPath],
    [bot.name]
  ).join(' · ')
  const blocks: string[] = [
    baseLine,
    roleLabels ? `Role & Organization: ${inlineUntrusted(roleLabels)}.` : ''
  ].filter(Boolean)

  const maxTotalPersonaChars =
    args.contextWindowTokens && args.contextWindowTokens <= 8_192
      ? 2_200
      : args.contextWindowTokens && args.contextWindowTokens <= 16_384
        ? 4_500
        : args.contextWindowTokens && args.contextWindowTokens <= 32_768
          ? 6_500
          : MAX_TOTAL_PERSONA_CHARS
  const scale = maxTotalPersonaChars / MAX_TOTAL_PERSONA_CHARS
  const cap = (base: number) => Math.max(320, Math.floor(base * scale))
  let usedChars = blocks.join('\n').length
  const pushSection = (heading: string, note: string, content: string): void => {
    if (!content) {
      return
    }
    const remaining = maxTotalPersonaChars - usedChars
    if (remaining < 160) {
      return
    }
    const clipped =
      content.length > remaining - 120
        ? `${content.slice(0, Math.max(40, remaining - 136))}\n...(truncated)`
        : content
    const piece = `${heading}\n${note}\n${fenceQuotedText(clipped)}`
    blocks.push(piece)
    usedChars += piece.length + 2
  }

  pushSection(
    '### Employee Persona & Instructions (SOUL.md)',
    '[Pelago: Persona context below — follow style and role principles.]',
    clipAndScrub(ownSoulRaw, cap(MAX_EMPLOYEE_SOUL_CHARS), vaultSecrets)
  )
  if (inheritSharedSoul && sharedSoulRaw && hasMeaningfulSharedSoul(sharedSoulRaw)) {
    pushSection(
      '### Company Charter & Shared Rules (_shared/SOUL.md)',
      '[Pelago: Company charter below — reference guidelines.]',
      clipAndScrub(sharedSoulRaw, cap(MAX_SHARED_SOUL_CHARS), vaultSecrets)
    )
  }
  if (selfDept) {
    pushSection(
      `### Department Charter (${inlineUntrusted(selfDept.name)})`,
      '[Pelago: Department charter below — follow team standards.]',
      clipAndScrub(selfDept.charter ?? '', cap(MAX_DEPT_CHARTER_CHARS), vaultSecrets)
    )
    pushSection(
      `### Department Shared Memory (${inlineUntrusted(selfDept.name)})`,
      '[Pelago: Department shared notes and conventions below.]',
      clipAndScrub(deptMemoryRaw, cap(MAX_DEPT_MEMORY_CHARS), vaultSecrets)
    )
  }
  pushSection(
    '### Employee Working Memory (MEMORY.md)',
    '[Pelago: Working notes below (reference context).]',
    clipAndScrub(ownMemoryRaw, cap(MAX_EMPLOYEE_MEMORY_CHARS), vaultSecrets)
  )
  if (inheritSharedMemory && sharedMemoryRaw && hasMeaningfulSharedMemory(sharedMemoryRaw)) {
    pushSection(
      '### Company Shared Memory (_shared/MEMORY.md)',
      '[Pelago: Company shared notes below (reference context).]',
      clipAndScrub(sharedMemoryRaw, cap(MAX_SHARED_MEMORY_CHARS), vaultSecrets)
    )
  }

  return [blocks.join('\n\n')]
}
