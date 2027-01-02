// Lossless delegation deliverable metadata parsing & full-report persistence into Shared Deliverable Zones.
import { randomUUID } from 'node:crypto'
import { lstat, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { Bot } from '../../../shared/bot-types'
import { clampUtf8TextPrefix } from '../../../shared/text/utf8-byte-limits'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { CLAIMS_ASKED_KEY, CLAIMS_MARK_KEY } from '../../../shared/ztc-bots/pelago-claims-mark'
import { SENT_BACK_ANSWER_KEY } from '../../../shared/ztc-bots/pelago-delegation-send-back'
import {
  parsePelagoCodeDeliverySummary,
  type PelagoCodeDeliverySummary
} from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoVerificationVerdict } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  isValidPelagoDepartmentId,
  type PelagoDepartmentRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { writeFileDurable } from '../../filesystem/durable-file-write'
import {
  isDescendantOrEqual,
  isENOENT
} from '../../filesystem/local-file-io/filesystem-path-containment'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { assertNoSymlinkBetween } from '../../pelago-direct/pelago-direct-path-primitives'
import { realpathAcrossWslDriveMount, windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { botsRootFolder } from '../bot-home'
import {
  collectAuthorizedDepartmentsForDeliverables,
  pelagoCompanyDeliverablesDir,
  pelagoDepartmentDeliverablesDir
} from '../pelago-shared-deliverables'

/** Per-sibling inline preview budget in batch-complete wakes (overflow is preserved losslessly on disk). */
export const DELEGATION_BATCH_INLINE_SUMMARY_CHARS = 2_400
/** Inline summary cap when auto-capturing a subordinate turn (overflow is persisted to `fullReportPath`). */
export const DELEGATION_AUTO_CAPTURE_INLINE_CHARS = 4_000

const DELEGATION_REPORTS_SUBDIR = 'delegations'
const MAX_PERSISTED_REPORT_BYTES = 512 * 1024

const RESERVED_DELEGATION_RESULT_KEYS = new Set([
  'artifactIds',
  'verification',
  'deliverablePaths',
  'files',
  'fullReportPath',
  'codeDelivery',
  'codeDeliveries',
  'deliverableChecks',
  'fileFacts',
  'reportChecks', CLAIMS_MARK_KEY, CLAIMS_ASKED_KEY, SENT_BACK_ANSWER_KEY
])

export type ParsedDelegationDeliverables = {
  artifactIds: string[]
  deliverablePaths: string[]
  fullReportPath: string | null
  codeDelivery: PelagoCodeDeliverySummary | null
  codeDeliveries: PelagoCodeDeliverySummary[]
  verification?: {
    verdict: PelagoVerificationVerdict
    groundedCount: number
    totalClaims: number
  }
}

/** Strips server-managed keys from untrusted caller/auto-captured result payloads. */
export function stripReservedDelegationResultFields(
  raw: Record<string, unknown> | null | undefined
): Record<string, unknown> | undefined {
  if (!raw) {
    return undefined
  }
  const cleaned: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!RESERVED_DELEGATION_RESULT_KEYS.has(key)) {
      cleaned[key] = value
    }
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined
}

function asStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return []
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of raw) {
    if (typeof item !== 'string') {
      continue
    }
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) {
      continue
    }
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

export function parseDelegationResultObject(
  resultJson: string | null | undefined
): Record<string, unknown> {
  if (!resultJson?.trim()) {
    return {}
  }
  try {
    const parsed: unknown = JSON.parse(resultJson)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified plain JSON object above.
      return parsed as Record<string, unknown>
    }
  } catch {
    // Ignore malformed JSON defensively.
  }
  return {}
}

export function parseDelegationDeliverables(
  resultJson: string | null | undefined
): ParsedDelegationDeliverables {
  const obj = parseDelegationResultObject(resultJson)
  const artifactIds = asStringList(obj.artifactIds)
  const deliverablePaths = asStringList([
    ...(Array.isArray(obj.deliverablePaths) ? obj.deliverablePaths : []),
    ...(Array.isArray(obj.files) ? obj.files : [])
  ])
  const fullReportPath =
    typeof obj.fullReportPath === 'string' && obj.fullReportPath.trim()
      ? obj.fullReportPath.trim()
      : null
  const primaryCodeDelivery = parsePelagoCodeDeliverySummary(obj.codeDelivery)
  const codeDeliveries: PelagoCodeDeliverySummary[] = []
  const seenWorktrees = new Set<string>()
  const pushCode = (cd: PelagoCodeDeliverySummary | null) => {
    if (!cd || seenWorktrees.has(cd.worktreeId) || codeDeliveries.length >= 6) {
      return
    }
    seenWorktrees.add(cd.worktreeId)
    codeDeliveries.push(cd)
  }
  pushCode(primaryCodeDelivery)
  if (Array.isArray(obj.codeDeliveries)) {
    for (const entry of obj.codeDeliveries) {
      pushCode(parsePelagoCodeDeliverySummary(entry))
    }
  }
  const codeDelivery = codeDeliveries[0] ?? null
  let verification: ParsedDelegationDeliverables['verification']
  if (obj.verification && typeof obj.verification === 'object' && !Array.isArray(obj.verification)) {
    const v = obj.verification as Record<string, unknown>
    if (
      (v.verdict === 'verified' ||
        v.verdict === 'partial' ||
        v.verdict === 'ungrounded' ||
        v.verdict === 'unverified') &&
      typeof v.groundedCount === 'number' &&
      typeof v.totalClaims === 'number'
    ) {
      verification = {
        verdict: v.verdict,
        groundedCount: v.groundedCount,
        totalClaims: v.totalClaims
      }
    }
  }
  return {
    artifactIds,
    deliverablePaths,
    fullReportPath,
    codeDelivery,
    codeDeliveries,
    ...(verification ? { verification } : {})
  }
}

export function mergeDelegationResultJson(
  existingResultJson: string | null | undefined,
  patch: Record<string, unknown>
): string {
  const base = parseDelegationResultObject(existingResultJson)
  return JSON.stringify({ ...base, ...patch })
}

/** A later version has a file of its own, so the earlier report in the history can still be read in full. */
function safeDelegationFilename(delegationId: string, version = 1): string {
  const cleaned = delegationId.replace(/[^A-Za-z0-9._-]/g, '_')
  return `${cleaned || 'delegation'}-report${version > 1 ? `-${version}` : ''}.md`
}

function resolveDelegationReportsBaseDir(args: {
  assigneeBot: Bot | null
  issuerBot?: Bot | null
  departments?: readonly PelagoDepartmentRecord[]
  botsRoot?: string | null
}): { root: string; baseDir: string } | null {
  let root = args.botsRoot
  if (root === undefined) {
    if (!hasAppEnvironment()) {
      return null
    }
    try {
      root = botsRootFolder()
    } catch {
      return null
    }
  }
  if (!root) {
    return null
  }
  const departments = args.departments
  let resolvedDeptId: string | null = null
  if (args.assigneeBot) {
    const orgDeptId = normalizeBotOrg(args.assigneeBot).departmentId
    if (departments && departments.length > 0) {
      const liveDept =
        (orgDeptId ? departments.find((d) => d.deptId === orgDeptId) : undefined) ??
        departments.find((d) => d.headBotId === args.assigneeBot!.id)
      if (liveDept && isValidPelagoDepartmentId(liveDept.deptId)) {
        // Only place the report in the assignee's department if the issuing superior can also read it.
        const issuerCanReadDept =
          !args.issuerBot ||
          collectAuthorizedDepartmentsForDeliverables(args.issuerBot, departments).some(
            (d) => d.deptId === liveDept.deptId
          )
        if (issuerCanReadDept) {
          resolvedDeptId = liveDept.deptId
        }
      }
    } else if (orgDeptId && isValidPelagoDepartmentId(orgDeptId)) {
      resolvedDeptId = orgDeptId
    }
  }
  if (resolvedDeptId) {
    return {
      root,
      baseDir: join(pelagoDepartmentDeliverablesDir(resolvedDeptId, root), DELEGATION_REPORTS_SUBDIR)
    }
  }
  return {
    root,
    baseDir: join(pelagoCompanyDeliverablesDir(root), DELEGATION_REPORTS_SUBDIR)
  }
}

/**
 * Persists a full, secret-scrubbed delegation report into a shared read-only report archive
 * readable by both assignee and superior bots without truncation loss.
 */
export async function persistFullDelegationReport(args: {
  delegation: Pick<PelagoDelegationRecord, 'delegationId' | 'title' | 'batchId'>
  assigneeBot: Bot | null
  issuerBot?: Bot | null
  departments?: readonly PelagoDepartmentRecord[]
  fullText: string
  /** Which report of the task this is; see `delegationReportVersion`. */
  version?: number
  botsRoot?: string | null
  vaultSecrets?: readonly string[]
}): Promise<string | null> {
  const trimmed = args.fullText.trim()
  if (!trimmed) {
    return null
  }
  const resolvedDirs = resolveDelegationReportsBaseDir({
    assigneeBot: args.assigneeBot,
    issuerBot: args.issuerBot,
    departments: args.departments,
    botsRoot: args.botsRoot
  })
  if (!resolvedDirs) {
    return null
  }
  const scrubbed = scrubDirectToolText(trimmed, args.vaultSecrets)
  const bounded =
    Buffer.byteLength(scrubbed, 'utf8') > MAX_PERSISTED_REPORT_BYTES
      ? `${clampUtf8TextPrefix(scrubbed, MAX_PERSISTED_REPORT_BYTES)}\n\n...(report capped at 512 KiB)`
      : scrubbed
  const safeTitle = scrubDirectToolText(args.delegation.title, args.vaultSecrets)
  const header = [
    `# Delegation Report · ${args.delegation.delegationId}`,
    `- **Task**: ${safeTitle}`,
    ...(args.delegation.batchId ? [`- **Batch**: ${args.delegation.batchId}`] : []),
    ...(args.assigneeBot ? [`- **Assignee**: ${args.assigneeBot.name}`] : []),
    '',
    '---',
    '',
    bounded,
    ''
  ].join('\n')
  try {
    const realBotsRoot = resolve(
      await realpathAcrossWslDriveMount(windowsFsPath(resolve(resolvedDirs.root))).catch(() =>
        resolve(resolvedDirs.root)
      )
    )
    const targetBaseAbs = resolve(windowsFsPath(resolvedDirs.baseDir))
    if (!isDescendantOrEqual(targetBaseAbs, realBotsRoot)) {
      return null
    }
    await assertNoSymlinkBetween(realBotsRoot, targetBaseAbs)
    await mkdir(windowsFsPath(targetBaseAbs), { recursive: true })
    const realDir = resolve(await realpathAcrossWslDriveMount(windowsFsPath(targetBaseAbs)))
    if (!isDescendantOrEqual(realDir, realBotsRoot)) {
      return null
    }
    const targetPath = join(realDir, safeDelegationFilename(args.delegation.delegationId, args.version))
    const existingInfo = await lstat(windowsFsPath(targetPath)).catch((err: unknown) =>
      isENOENT(err) ? null : Promise.reject(err)
    )
    if (existingInfo?.isSymbolicLink() || existingInfo?.isDirectory()) {
      return null
    }
    const tmpPath = `${targetPath}.${randomUUID()}.tmp`
    await writeFileDurable(windowsFsPath(tmpPath), windowsFsPath(targetPath), header)
    return targetPath
  } catch {
    return null
  }
}
