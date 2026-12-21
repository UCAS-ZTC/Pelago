// Deterministic Home Dashboard Executive Briefing Card projection for owner-dispatched directives.
import { basename } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { PELAGO_MAX_DELEGATION_DEPTH } from '../../../shared/ztc-bots/pelago-org-schema'
import type {
  ZtcCardAction,
  ZtcCardBlock,
  ZtcCardStatus,
  ZtcMetricItem
} from '../../../shared/ztc-cards/ztc-card-types'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { ZtcCardUpsertInput } from '../ztc-cards/ztc-cards-store'
import { resolveActiveOrgPreambleLocale } from '../ztc-shared/ztc-shared-topics-preamble'
import { parseDelegationDeliverables } from './pelago-delegation-deliverables'
import type { PelagoOrgRemote } from './pelago-org-ops'

const briefingCardLocks = new Map<string, Promise<void>>()

const SETTLED_CHILD_STATUSES = new Set<PelagoDelegationStatus>([
  'submitted',
  'accepted',
  'failed',
  'escalated',
  'stalled',
  'canceled'
])

const CHILD_STATUS_LABELS: Record<PelagoDelegationStatus, readonly [string, string]> = {
  assigned: ['执行中', 'In progress'],
  in_progress: ['执行中', 'In progress'],
  submitted: ['已汇报', 'Reported'],
  accepted: ['已验收', 'Accepted'],
  rejected: ['返工中', 'Rework'],
  failed: ['失败', 'Failed'],
  escalated: ['已上报阻塞', 'Escalated'],
  stalled: ['超时停滞', 'Stalled'],
  canceled: ['已取消', 'Canceled']
}

export function delegationBriefingCardId(delegationId: string): string {
  const slug = delegationId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `directive-${slug || 'task'}`.slice(0, 80)
}

function clampText(text: string, maxChars: number): string {
  const trimmed = text.trim()
  return trimmed.length <= maxChars ? trimmed : `${trimmed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`
}

function escapeMdInline(text: string): string {
  return text.replace(/[\r\n]+/g, ' ').replace(/[`*_[\]<>\\]/g, (ch) => `\\${ch}`).trim()
}

function isReworkingRoot(root: PelagoDelegationRecord): boolean {
  return root.status === 'rejected' || (root.status === 'in_progress' && root.revisionCount > 0)
}

function cardStatusForDelegation(root: PelagoDelegationRecord, verdict?: string): ZtcCardStatus {
  if (root.status === 'assigned' || root.status === 'in_progress' || root.status === 'rejected') {
    return 'running'
  }
  if (root.status === 'submitted') {
    return verdict === 'partial' || verdict === 'ungrounded' ? 'warn' : 'ok'
  }
  if (root.status === 'accepted') {
    return 'ok'
  }
  if (root.status === 'stalled' || root.status === 'escalated') {
    return 'warn'
  }
  return root.status === 'failed' ? 'error' : 'neutral'
}

function buildSubtitle(
  root: PelagoDelegationRecord,
  assigneeName: string,
  settled: number,
  total: number,
  isZh: boolean
): string {
  const childSuffix =
    total > 0 ? (isZh ? ` · 子任务 ${settled}/${total}` : ` · ${settled}/${total} subtasks`) : ''
  const rev = `${root.revisionCount}/${root.maxRevisions}`
  if (isReworkingRoot(root)) {
    return isZh
      ? `返工修订中（第 ${rev} 轮）· ${assigneeName}${childSuffix}`
      : `Rework in progress (Rev ${rev}) · ${assigneeName}${childSuffix}`
  }
  const table: Record<PelagoDelegationStatus, readonly [string, string]> = {
    assigned: [`执行中 · ${assigneeName} 统筹推进${childSuffix}`, `In progress · Coordinated by ${assigneeName}${childSuffix}`],
    in_progress: [`执行中 · ${assigneeName} 统筹推进${childSuffix}`, `In progress · Coordinated by ${assigneeName}${childSuffix}`],
    rejected: [`返工修订中（第 ${rev} 轮）· ${assigneeName}`, `Rework in progress (Rev ${rev}) · ${assigneeName}`],
    submitted: [`待验收 · ${assigneeName} 已提交结论${childSuffix}`, `Ready for review · Delivered by ${assigneeName}${childSuffix}`],
    accepted: [`已验收结单 · ${assigneeName}${childSuffix}`, `Accepted · Completed by ${assigneeName}${childSuffix}`],
    escalated: [`需关注 · ${assigneeName} 上报阻塞`, `Needs attention · Escalated by ${assigneeName}`],
    stalled: [`需关注 · 任务停滞超时`, `Needs attention · Delegation stalled`],
    failed: [`执行失败 · ${assigneeName}`, `Failed · ${assigneeName}`],
    canceled: [`已取消 · ${assigneeName}`, `Canceled · ${assigneeName}`]
  }
  return table[root.status][isZh ? 0 : 1]
}

async function collectDescendantDelegations(
  store: PelagoOrgRemote,
  rootId: string
): Promise<PelagoDelegationRecord[]> {
  const seen = new Set<string>([rootId])
  const out: PelagoDelegationRecord[] = []
  let frontier = [rootId]
  for (let depth = 0; depth < PELAGO_MAX_DELEGATION_DEPTH && frontier.length > 0 && out.length < 50; depth += 1) {
    const batches = await Promise.all(
      frontier.map((parentId) => store.listDelegations({ parentDelegationId: parentId, limit: 50 }))
    )
    const nextFrontier: string[] = []
    for (const rows of batches) {
      for (const row of rows) {
        if (!seen.has(row.delegationId) && out.length < 50) {
          seen.add(row.delegationId)
          out.push(row)
          nextFrontier.push(row.delegationId)
        }
      }
    }
    frontier = nextFrontier
  }
  return out.toSorted((a, b) => a.createdAt - b.createdAt || a.delegationId.localeCompare(b.delegationId))
}

function buildBriefingCardInput(
  root: PelagoDelegationRecord,
  descendants: readonly PelagoDelegationRecord[],
  botsById: ReadonlyMap<string, Bot>,
  isZh: boolean,
  vaultSecrets: readonly string[]
): ZtcCardUpsertInput {
  const scrub = (raw: string) => scrubDirectToolText(raw, vaultSecrets)
  const assigneeName = scrub(botsById.get(root.assigneeBotId)?.name ?? root.assigneeBotId)
  const reworking = isReworkingRoot(root)
  const deliverables = reworking
    ? { artifactIds: [] as string[], deliverablePaths: [] as string[], fullReportPath: null, codeDelivery: null }
    : parseDelegationDeliverables(root.resultJson)
  const files = [...new Set([...deliverables.deliverablePaths, ...(deliverables.fullReportPath ? [deliverables.fullReportPath] : [])])]
  const settledCount = descendants.filter((c) => SETTLED_CHILD_STATUSES.has(c.status)).length
  const blocks: ZtcCardBlock[] = []

  if (descendants.length > 0) {
    blocks.push({
      type: 'progress',
      id: 'subtasks-progress',
      items: [{ label: isZh ? '子任务协同进度' : 'Subtask Progress', value: settledCount, max: descendants.length, detail: `${settledCount}/${descendants.length}` }]
    })
  }

  const metrics: ZtcMetricItem[] = []
  if (descendants.length > 0) {
    metrics.push({ label: isZh ? '协同子任务' : 'Subtasks', value: `${settledCount}/${descendants.length}` })
  }
  const deliverableCount = files.length + deliverables.artifactIds.length
  if (deliverableCount > 0) {
    metrics.push({ label: isZh ? '交付产物' : 'Deliverables', value: String(deliverableCount) })
  }
  if (deliverables.codeDelivery) {
    const cd = deliverables.codeDelivery
    metrics.push({
      label: isZh ? '代码变更' : 'Code Diff',
      value: `+${cd.addedLines} / -${cd.removedLines}`,
      delta: scrub(cd.branch)
    })
  }
  if (deliverables.verification) {
    metrics.push({
      label: isZh ? '证据核验' : 'Verification',
      value: `${deliverables.verification.groundedCount}/${deliverables.verification.totalClaims}`
    })
  }
  if (metrics.length > 0) {
    blocks.push({ type: 'metrics', id: 'directive-metrics', items: metrics.slice(0, 6) })
  }

  const mdParts: string[] = []
  if (reworking && root.feedback?.trim()) {
    mdParts.push(`${isZh ? '**返工意见**：' : '**Rework Feedback**: '}${clampText(scrub(root.feedback), 600)}`)
  } else if (root.status === 'canceled' && root.feedback?.trim()) {
    mdParts.push(`${isZh ? '**取消原因**：' : '**Cancellation Note**: '}${clampText(scrub(root.feedback), 600)}`)
  } else if ((root.status === 'submitted' || root.status === 'accepted') && root.summary?.trim()) {
    mdParts.push(clampText(scrub(root.summary), 1_800))
  } else if ((root.status === 'failed' || root.status === 'escalated' || root.status === 'stalled') && root.lastError?.trim()) {
    mdParts.push(`${isZh ? '**异常说明**：' : '**Blocker / Error**: '}${clampText(scrub(root.lastError), 600)}`)
  } else if (root.body.trim()) {
    mdParts.push(clampText(scrub(root.body), 420))
  }

  if (descendants.length > 0) {
    const childLines = descendants.slice(0, 8).map((child) => {
      const subName = escapeMdInline(scrub(botsById.get(child.assigneeBotId)?.name ?? child.assigneeBotId))
      const label = CHILD_STATUS_LABELS[child.status][isZh ? 0 : 1]
      return `- **${subName}**（${label}）：${escapeMdInline(clampText(scrub(child.title), 80))}`
    })
    if (descendants.length > 8) {
      childLines.push(isZh ? `- ……及其他 ${descendants.length - 8} 项子任务` : `- …and ${descendants.length - 8} more subtasks`)
    }
    mdParts.push(`${isZh ? '**协同进展**' : '**Team Progress**'}\n${childLines.join('\n')}`)
  }

  if (files.length > 0) {
    const names = files
      .slice(0, 4)
      .map((p) => `\`${scrub(basename(p)).replaceAll('`', "'")}\``)
      .join(' · ')
    mdParts.push(isZh ? `**关联交付文件**：${names}` : `**Deliverables**: ${names}`)
  }

  if (mdParts.length > 0) {
    blocks.push({ type: 'markdown', id: 'directive-body', content: mdParts.join('\n\n') })
  }

  const safeTitle = clampText(scrub(root.title), 120)
  const actions: ZtcCardAction[] = [
    {
      id: 'follow-up',
      label: isZh ? `追问${assigneeName}` : `Follow up with ${assigneeName}`,
      variant: 'outline',
      kind: 'ask_bot',
      botId: root.assigneeBotId,
      prompt: isZh
        ? `请汇报监管任务 ${root.delegationId}（${safeTitle}）的最新进展、风险与下一步建议。`
        : `Please give a concise update on directive ${root.delegationId} ("${safeTitle}"), including risks and next steps.`
    }
  ]

  const firstArtifactId = deliverables.artifactIds[0]
  return {
    cardId: delegationBriefingCardId(root.delegationId),
    ownerBotId: root.assigneeBotId,
    title: safeTitle,
    subtitle: clampText(buildSubtitle(root, assigneeName, settledCount, descendants.length, isZh), 200),
    status: cardStatusForDelegation(root, deliverables.verification?.verdict),
    tags: ['directive', 'briefing'],
    blocks,
    actions,
    // Always pass explicit `null` when absent so stale verified badges never survive rework or Rev 2 without artifacts.
    evidence: firstArtifactId
      ? {
          artifactId: firstArtifactId,
          verdict: deliverables.verification?.verdict ?? 'unverified',
          label: isZh ? '证据溯源' : 'Evidence'
        }
      : null,
    updatedByBotId: root.assigneeBotId
  }
}

async function resolveOwnerRootDelegation(
  store: PelagoOrgRemote,
  delegation: PelagoDelegationRecord
): Promise<PelagoDelegationRecord | null> {
  let cursor: PelagoDelegationRecord = delegation
  for (let hop = 0; hop < PELAGO_MAX_DELEGATION_DEPTH + 2 && cursor.parentDelegationId; hop += 1) {
    const parent = await store.getDelegation(cursor.parentDelegationId)
    if (!parent) {
      return null
    }
    cursor = parent
  }
  return cursor.issuerBotId === null && cursor.parentDelegationId === null ? cursor : null
}

/** Projects any owner-dispatched directive (and its subtree subtasks) into a live Home Dashboard briefing card. */
export async function syncOwnerDelegationBriefingCard(
  deps: {
    store: PelagoOrgRemote
    bots?: readonly Bot[]
    listBots?: () => readonly Bot[]
    upsertCard: (input: ZtcCardUpsertInput) => Promise<unknown>
    removeCard?: (ownerBotId: string, cardId: string) => Promise<unknown>
    uiLanguage?: string | null
    readUiLanguage?: () => string | undefined
    collectVaultSecrets?: () => Promise<readonly string[]>
  },
  delegation: PelagoDelegationRecord
): Promise<void> {
  const root = await resolveOwnerRootDelegation(deps.store, delegation)
  if (!root) {
    return
  }
  await runKeyedSerializedOperation(briefingCardLocks, root.delegationId, async () => {
    const freshRoot = (await deps.store.getDelegation(root.delegationId)) ?? root
    const liveBots = deps.listBots ? deps.listBots() : (deps.bots ?? [])
    const botsById = new Map(liveBots.map((bot) => [bot.id, bot]))
    const cardId = delegationBriefingCardId(freshRoot.delegationId)
    // Never resurrect orphan cards owned by deleted bots (whose `ask_bot` button would be broken).
    if (!botsById.has(freshRoot.assigneeBotId)) {
      await deps.removeCard?.(freshRoot.assigneeBotId, cardId).catch(() => undefined)
      return
    }
    const [descendants, vaultSecrets] = await Promise.all([
      collectDescendantDelegations(deps.store, freshRoot.delegationId),
      deps.collectVaultSecrets ? deps.collectVaultSecrets().catch(() => []) : Promise.resolve([])
    ])
    const resolvedLocale = resolveActiveOrgPreambleLocale(
      deps.readUiLanguage?.() ?? deps.uiLanguage ?? undefined
    )
    const isZh = resolvedLocale.toLowerCase().startsWith('zh')
    const payload = buildBriefingCardInput(freshRoot, descendants, botsById, isZh, vaultSecrets)
    await deps.upsertCard(payload)
  })
}
