// Pure parser for PelagoDelegationRow deliverable files, artifacts, code deliveries, and verification badges.
import {
  parsePelagoCodeDeliverySummary,
  type PelagoCodeDeliverySummary
} from '../../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoVerificationVerdict } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'

export type ParsedDelegationUiDeliverables = {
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

function normalizeStringList(raw: unknown): string[] {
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

function isVerdict(value: unknown): value is PelagoVerificationVerdict {
  return (
    value === 'verified' ||
    value === 'partial' ||
    value === 'ungrounded' ||
    value === 'unverified'
  )
}

function emptyDeliverables(): ParsedDelegationUiDeliverables {
  return {
    artifactIds: [],
    deliverablePaths: [],
    fullReportPath: null,
    codeDelivery: null,
    codeDeliveries: []
  }
}

export function parseDelegationUiDeliverables(
  resultJson: string | null | undefined
): ParsedDelegationUiDeliverables {
  if (!resultJson?.trim()) {
    return emptyDeliverables()
  }
  try {
    const parsed: unknown = JSON.parse(resultJson)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return emptyDeliverables()
    }
    const obj = parsed as Record<string, unknown>
    const artifactIds = normalizeStringList(obj.artifactIds)
    const deliverablePaths = normalizeStringList([
      ...(Array.isArray(obj.deliverablePaths) ? obj.deliverablePaths : []),
      ...(Array.isArray(obj.files) ? obj.files : [])
    ])
    const fullReportPath =
      typeof obj.fullReportPath === 'string' && obj.fullReportPath.trim()
        ? obj.fullReportPath.trim()
        : null
    const codeDeliveries: PelagoCodeDeliverySummary[] = []
    const seenWts = new Set<string>()
    const addCode = (cd: PelagoCodeDeliverySummary | null) => {
      if (!cd || seenWts.has(cd.worktreeId) || codeDeliveries.length >= 6) {
        return
      }
      seenWts.add(cd.worktreeId)
      codeDeliveries.push(cd)
    }
    addCode(parsePelagoCodeDeliverySummary(obj.codeDelivery))
    if (Array.isArray(obj.codeDeliveries)) {
      for (const item of obj.codeDeliveries) {
        addCode(parsePelagoCodeDeliverySummary(item))
      }
    }
    const codeDelivery = codeDeliveries[0] ?? null
    let verification: ParsedDelegationUiDeliverables['verification']
    if (obj.verification && typeof obj.verification === 'object' && !Array.isArray(obj.verification)) {
      const v = obj.verification as Record<string, unknown>
      if (
        isVerdict(v.verdict) &&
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
  } catch {
    return emptyDeliverables()
  }
}

/** Every file of a result, the employee's own files before the report Pelago saved. */
export function deliverableFilesOf(parsed: ParsedDelegationUiDeliverables): string[] {
  return [
    ...new Set([
      ...parsed.deliverablePaths,
      ...(parsed.fullReportPath ? [parsed.fullReportPath] : [])
    ])
  ]
}

export function isServerPersistedFullReportPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase()
  return normalized.includes('/deliverables/delegations/') && /-report(?:-\d+)?\.md$/.test(normalized)
}
