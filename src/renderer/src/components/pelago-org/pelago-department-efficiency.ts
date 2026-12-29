// Pure per-department delegation delivery & efficiency aggregation for PelagoDepartmentEfficiencyCard.
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoDepartmentAccent,
  PelagoDepartmentRecord
} from '../../../../shared/ztc-bots/pelago-department-schema'

export type DepartmentEfficiencyRow = {
  id: string
  name: string
  accentToken: PelagoDepartmentAccent
  isUnassigned: boolean
  memberCount: number
  total: number
  accepted: number
  /** Finished tasks waiting for review (owner + manager combined). */
  submitted: number
  /** Subset of `submitted` waiting for the owner directly (issuerBotId === null). */
  submittedForOwner: number
  active: number
  stalled: number
  failed: number
  autoCapturedCount: number
  settledForAutoCount: number
  reworkCount: number
  avgCycleMinutes: number | null
}

export type DepartmentEfficiencySummary = {
  rows: DepartmentEfficiencyRow[]
  maxRowTotal: number
  total: number
  accepted: number
  submitted: number
  submittedForOwner: number
  active: number
  stalled: number
  failed: number
  autoCapturedPct: number | null
  reworkCount: number
}

const UNASSIGNED_KEY = '__unassigned__'

export function computeDepartmentEfficiency(
  departments: readonly PelagoDepartmentRecord[],
  bots: readonly Bot[],
  delegations: readonly PelagoDelegationRecord[],
  unassignedLabel: string
): DepartmentEfficiencySummary {
  const validDeptIds = new Set(departments.map((d) => d.deptId))
  const ledDeptByBotId = new Map<string, string>()
  for (const dept of departments) {
    if (dept.headBotId && !ledDeptByBotId.has(dept.headBotId)) {
      ledDeptByBotId.set(dept.headBotId, dept.deptId)
    }
  }

  const botDeptKey = new Map<string, string>()
  const memberCountByKey = new Map<string, number>()
  for (const bot of bots) {
    const raw = bot.org?.departmentId
    const key =
      (raw && validDeptIds.has(raw) ? raw : null) ?? ledDeptByBotId.get(bot.id) ?? UNASSIGNED_KEY
    botDeptKey.set(bot.id, key)
    memberCountByKey.set(key, (memberCountByKey.get(key) ?? 0) + 1)
  }

  type Bucket = DepartmentEfficiencyRow & { cycleSumMs: number; cycleCount: number; order: number }
  const buckets = new Map<string, Bucket>()

  const makeBucket = (
    id: string,
    name: string,
    accentToken: PelagoDepartmentAccent,
    isUnassigned: boolean,
    order: number
  ): Bucket => ({
    id,
    name,
    accentToken,
    isUnassigned,
    memberCount: memberCountByKey.get(id) ?? 0,
    total: 0,
    accepted: 0,
    submitted: 0,
    submittedForOwner: 0,
    active: 0,
    stalled: 0,
    failed: 0,
    autoCapturedCount: 0,
    settledForAutoCount: 0,
    reworkCount: 0,
    avgCycleMinutes: null,
    cycleSumMs: 0,
    cycleCount: 0,
    order
  })

  for (const dept of departments) {
    buckets.set(
      dept.deptId,
      makeBucket(dept.deptId, dept.name, dept.accentToken, false, dept.sortOrder)
    )
  }

  let total = 0
  let accepted = 0
  let submitted = 0
  let submittedForOwner = 0
  let active = 0
  let stalled = 0
  let failed = 0
  let autoCapturedCount = 0
  let settledForAutoCount = 0
  let reworkCount = 0

  for (const del of delegations) {
    if (del.status === 'canceled') {
      continue
    }
    const key = botDeptKey.get(del.assigneeBotId) ?? UNASSIGNED_KEY
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = makeBucket(UNASSIGNED_KEY, unassignedLabel, 'muted', true, Number.MAX_SAFE_INTEGER)
      buckets.set(UNASSIGNED_KEY, bucket)
    }
    bucket.total += 1
    total += 1
    if (del.revisionCount > 0) {
      bucket.reworkCount += del.revisionCount
      reworkCount += del.revisionCount
    }
    if (del.status === 'accepted') {
      bucket.accepted += 1
      accepted += 1
      bucket.settledForAutoCount += 1
      settledForAutoCount += 1
      if (del.autoCaptured) {
        bucket.autoCapturedCount += 1
        autoCapturedCount += 1
      }
      if (del.settledAt !== null && del.settledAt >= del.createdAt) {
        bucket.cycleSumMs += del.settledAt - del.createdAt
        bucket.cycleCount += 1
      }
    } else if (del.status === 'submitted') {
      bucket.submitted += 1
      submitted += 1
      if (!del.issuerBotId) {
        bucket.submittedForOwner += 1
        submittedForOwner += 1
      }
      bucket.settledForAutoCount += 1
      settledForAutoCount += 1
      if (del.autoCaptured) {
        bucket.autoCapturedCount += 1
        autoCapturedCount += 1
      }
    } else if (del.status === 'stalled') {
      bucket.stalled += 1
      stalled += 1
    } else if (del.status === 'failed' || del.status === 'escalated') {
      bucket.failed += 1
      failed += 1
    } else {
      bucket.active += 1
      active += 1
    }
  }

  const rows: DepartmentEfficiencyRow[] = [...buckets.values()]
    .toSorted(
      (a, b) =>
        b.total - a.total ||
        Number(a.isUnassigned) - Number(b.isUnassigned) ||
        a.order - b.order ||
        a.name.localeCompare(b.name)
    )
    .map(({ cycleSumMs, cycleCount, order: _order, ...rest }) => ({
      ...rest,
      avgCycleMinutes:
        cycleCount > 0 ? Math.max(1, Math.round(cycleSumMs / cycleCount / 60_000)) : null
    }))

  const maxRowTotal = rows.reduce((max, row) => Math.max(max, row.total), 0)
  const autoCapturedPct =
    settledForAutoCount > 0 ? Math.round((autoCapturedCount / settledForAutoCount) * 100) : null

  return {
    rows,
    maxRowTotal,
    total,
    accepted,
    submitted,
    submittedForOwner,
    active,
    stalled,
    failed,
    autoCapturedPct,
    reworkCount
  }
}
