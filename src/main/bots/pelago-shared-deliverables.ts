// Scoped shared deliverable workspaces (company, department, and active War Room) for cross-bot file handoffs.
import { lstat, mkdir, stat } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../shared/bot-types'
import { inlineUntrusted } from '../../shared/quoted-text-fence'
import {
  isValidPelagoDepartmentId,
  type PelagoDepartmentRecord
} from '../../shared/ztc-bots/pelago-department-schema'
import { normalizeBotOrg } from '../../shared/ztc-bots/pelago-org-tree'
import { ZTC_SHARED_FOLDER_NAME } from '../../shared/ztc-bots/ztc-shared-bot-contract'
import { isDescendantOrEqual } from '../filesystem/local-file-io/filesystem-path-containment'
import { assertNoSymlinkBetween } from '../pelago-direct/pelago-direct-path-primitives'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { botsRootFolder } from './bot-home'
import { PELAGO_DEPARTMENTS_FOLDER } from './pelago-org/pelago-department-memory'
import { resolveActivePelagoGroupContext } from './pelago-org/pelago-group-context-registry'

export const PELAGO_DELIVERABLES_SUBDIR = 'deliverables'
export const PELAGO_SHARED_EXPORTS_SUBDIR = 'exports'

const MAX_DEPARTMENT_DELIVERABLE_ZONES = 20

export type SharedDeliverableZoneKind = 'company' | 'department' | 'channel' | 'company_exports'

export type SharedDeliverableZone = {
  kind: SharedDeliverableZoneKind
  label: string
  rootPath: string
  writable: boolean
  departmentId?: string
  groupId?: string
}

function dedupePathKey(absPath: string): string {
  return process.platform === 'win32' ? absPath.toLowerCase() : absPath
}

function safeDefaultBotsRoot(): string | null {
  if (!hasAppEnvironment()) {
    return null
  }
  try {
    return botsRootFolder()
  } catch {
    return null
  }
}

export function pelagoCompanyDeliverablesDir(botsRoot: string = botsRootFolder()): string {
  return resolve(join(botsRoot, ZTC_SHARED_FOLDER_NAME, PELAGO_DELIVERABLES_SUBDIR))
}

export function pelagoCompanyExportsDir(botsRoot: string = botsRootFolder()): string {
  return resolve(join(botsRoot, ZTC_SHARED_FOLDER_NAME, PELAGO_SHARED_EXPORTS_SUBDIR))
}

export function pelagoDepartmentDeliverablesDir(
  deptId: string,
  botsRoot: string = botsRootFolder()
): string {
  const trimmed = deptId.trim()
  if (!isValidPelagoDepartmentId(trimmed)) {
    throw new Error(`Invalid department id for deliverables: ${deptId}`)
  }
  return resolve(join(botsRoot, PELAGO_DEPARTMENTS_FOLDER, trimmed, PELAGO_DELIVERABLES_SUBDIR))
}

/** Collects departments whose shared deliverables folder `bot` may read and write. */
export function collectAuthorizedDepartmentsForDeliverables(
  bot: Bot,
  departments: readonly PelagoDepartmentRecord[]
): PelagoDepartmentRecord[] {
  if (departments.length === 0) {
    return []
  }
  const org = normalizeBotOrg(bot)
  if (org.role === 'chief') {
    return departments.slice(0, MAX_DEPARTMENT_DELIVERABLE_ZONES)
  }
  const byId = new Map(departments.map((d) => [d.deptId, d]))
  const childrenByParent = new Map<string, PelagoDepartmentRecord[]>()
  for (const dept of departments) {
    if (dept.parentDeptId) {
      const list = childrenByParent.get(dept.parentDeptId) ?? []
      list.push(dept)
      childrenByParent.set(dept.parentDeptId, list)
    }
  }
  const authorized = new Set<string>()
  if (org.departmentId && byId.has(org.departmentId)) {
    authorized.add(org.departmentId)
  }
  // Department heads supervise their own department and all descendant sub-departments.
  const queue: string[] = departments
    .filter((dept) => dept.headBotId === bot.id)
    .map((dept) => dept.deptId)
  while (queue.length > 0) {
    const cur = queue.shift()!
    if (authorized.has(cur) && cur !== org.departmentId) {
      continue
    }
    authorized.add(cur)
    for (const child of childrenByParent.get(cur) ?? []) {
      if (!authorized.has(child.deptId)) {
        queue.push(child.deptId)
      }
    }
  }
  return departments
    .filter((dept) => authorized.has(dept.deptId))
    .slice(0, MAX_DEPARTMENT_DELIVERABLE_ZONES)
}

/** The real folder behind `rawPath`; null when it is missing, a link, or outside the given root. */
export async function resolveCanonicalDir(
  rawPath: string,
  ensureExists: boolean,
  mustStayInsideRealRoot?: string | null
): Promise<string | null> {
  if (!rawPath || !isAbsolute(rawPath) || /^[\\/]{2}/.test(rawPath)) {
    return null
  }
  const abs = resolve(windowsFsPath(rawPath))
  try {
    if (mustStayInsideRealRoot) {
      if (!isDescendantOrEqual(abs, mustStayInsideRealRoot)) {
        return null
      }
      await assertNoSymlinkBetween(mustStayInsideRealRoot, abs)
    }
    if (ensureExists) {
      await mkdir(windowsFsPath(abs), { recursive: true })
    }
    const linfo = await lstat(windowsFsPath(abs))
    if (linfo.isSymbolicLink() || !linfo.isDirectory()) {
      return null
    }
    const real = resolve(await realpathAcrossWslDriveMount(windowsFsPath(abs)))
    if (mustStayInsideRealRoot && !isDescendantOrEqual(real, mustStayInsideRealRoot)) {
      return null
    }
    return (await stat(windowsFsPath(real))).isDirectory() ? real : null
  } catch {
    return null
  }
}

/**
 * Resolves all shared deliverable zones authorized for `bot` in the current session.
 * External / non-owner turns (`actsForOwner !== true`) receive zero shared zones.
 */
export async function resolveSharedDeliverableZonesForBot(args: {
  bot: Bot | null
  actsForOwner: boolean
  sessionId?: string
  departments?: readonly PelagoDepartmentRecord[]
  botsRoot?: string | null
  ensureDirs?: boolean
}): Promise<SharedDeliverableZone[]> {
  if (!args.bot || !args.actsForOwner) {
    return []
  }
  const resolvedBotsRoot = args.botsRoot !== undefined ? args.botsRoot : safeDefaultBotsRoot()
  const realBotsRoot = resolvedBotsRoot
    ? await realpathAcrossWslDriveMount(windowsFsPath(resolve(resolvedBotsRoot)))
        .then(resolve)
        .catch(() => resolve(windowsFsPath(resolvedBotsRoot)))
    : null
  const ensureDirs = args.ensureDirs !== false
  const zones: SharedDeliverableZone[] = []
  const seen = new Set<string>()

  const pushZone = async (
    rawPath: string,
    meta: Omit<SharedDeliverableZone, 'rootPath'>,
    shouldCreate: boolean,
    confinedRoot?: string | null
  ): Promise<void> => {
    const real = await resolveCanonicalDir(rawPath, shouldCreate, confinedRoot)
    if (!real) {
      return
    }
    // Never expose the top-level botsRoot itself as a shared zone.
    if (realBotsRoot && dedupePathKey(real) === dedupePathKey(realBotsRoot)) {
      return
    }
    const key = dedupePathKey(real)
    if (seen.has(key)) {
      return
    }
    seen.add(key)
    zones.push({ ...meta, rootPath: real })
  }

  // 1. Active War Room / channel workspace directory (writable by all active channel members).
  if (args.sessionId) {
    const groupCtx = await resolveActivePelagoGroupContext(args.sessionId).catch(() => null)
    const isActiveMember =
      !groupCtx?.memberBotIds || groupCtx.memberBotIds.includes(args.bot.id)
    if (groupCtx?.folderPath && isActiveMember) {
      const candidateAbs = resolve(windowsFsPath(groupCtx.folderPath))
      const insideBotsRoot =
        realBotsRoot !== null && isDescendantOrEqual(candidateAbs, realBotsRoot)
      await pushZone(
        groupCtx.folderPath,
        {
          kind: 'channel',
          label: `Channel Workspace (${groupCtx.groupName})`,
          writable: true,
          groupId: groupCtx.groupId
        },
        ensureDirs,
        insideBotsRoot ? realBotsRoot : null
      )
    }
  }

  if (resolvedBotsRoot && realBotsRoot) {
    // 2. Authorized department shared deliverables folders.
    const authDepts = collectAuthorizedDepartmentsForDeliverables(
      args.bot,
      args.departments ?? []
    )
    for (const dept of authDepts) {
      try {
        const dir = pelagoDepartmentDeliverablesDir(dept.deptId, realBotsRoot)
        await pushZone(
          dir,
          {
            kind: 'department',
            label: `Department Deliverables (${dept.name})`,
            writable: true,
            departmentId: dept.deptId
          },
          ensureDirs,
          realBotsRoot
        )
      } catch {
        // Ignore invalid department id defensively.
      }
    }

    // 3. Company-wide shared deliverables dropbox (read & write for all owner-acting bots).
    await pushZone(
      pelagoCompanyDeliverablesDir(realBotsRoot),
      { kind: 'company', label: 'Company Shared Deliverables', writable: true },
      ensureDirs,
      realBotsRoot
    )

    // 4. Company-wide pipeline exports folder (read-only).
    await pushZone(
      pelagoCompanyExportsDir(realBotsRoot),
      { kind: 'company_exports', label: 'Company Shared Exports (Read-Only)', writable: false },
      false,
      realBotsRoot
    )
  }

  return zones
}

export function splitSharedDeliverableDirs(zones: readonly SharedDeliverableZone[]): {
  writableDirs: string[]
  readonlyDirs: string[]
} {
  const writableDirs: string[] = []
  const readonlyDirs: string[] = []
  for (const zone of zones) {
    if (zone.writable) {
      writableDirs.push(zone.rootPath)
    } else {
      readonlyDirs.push(zone.rootPath)
    }
  }
  return { writableDirs, readonlyDirs }
}

export function mergeUniqueAllowedDirs(
  ...lists: readonly (readonly string[] | undefined)[]
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const list of lists) {
    for (const dir of list ?? []) {
      const trimmed = dir.trim()
      if (!trimmed) {
        continue
      }
      const key = dedupePathKey(trimmed)
      if (!seen.has(key)) {
        seen.add(key)
        out.push(trimmed)
      }
    }
  }
  return out
}

export function formatSharedDeliverablesSection(zones: readonly SharedDeliverableZone[]): string {
  if (zones.length === 0) {
    return ''
  }
  const writable = zones.filter((z) => z.writable)
  const readonly = zones.filter((z) => !z.writable)
  const lines: string[] = [
    '### Shared Deliverable Workspaces (Cross-Employee Handoff)',
    'Write reports, drafts, tables, and handoff files into these authorized shared folders (by absolute path via `write_file` / `edit_file`) so teammates and superiors can read them directly via `read_file` / `list_files` / `grep` / `extract_grounded`:'
  ]
  for (const zone of writable) {
    lines.push(`- **${inlineUntrusted(zone.label)}** [read/write]: \`${inlineUntrusted(zone.rootPath)}\``)
  }
  for (const zone of readonly) {
    lines.push(`- **${inlineUntrusted(zone.label)}** [read-only]: \`${inlineUntrusted(zone.rootPath)}\``)
  }
  return lines.join('\n')
}

export function appendSharedDeliverablesSection(
  base: string | null,
  zones: readonly SharedDeliverableZone[]
): string | null {
  const section = formatSharedDeliverablesSection(zones)
  if (!section) {
    return base
  }
  const trimmed = base?.trim()
  return trimmed ? `${trimmed}\n\n${section}` : section
}
