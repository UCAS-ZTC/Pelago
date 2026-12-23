// Deterministic Home Dashboard Executive Briefing Card projection for owner-dispatched directives.
import { basename } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { PELAGO_MAX_DELEGATION_DEPTH } from '../../../shared/ztc-bots/pelago-org-schema'
import type { PelagoVerifiedArtifactSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type {
  ZtcCardBlock,
  ZtcCardStatus,
  ZtcMetricItem
} from '../../../shared/ztc-cards/ztc-card-types'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { ZtcCardUpsertInput } from '../ztc-cards/ztc-cards-store'
import { resolveActiveOrgPreambleLocale } from '../ztc-shared/ztc-shared-topics-preamble'
import {
  buildBriefingActions,
  buildBriefingSubtitle,
  childStatusLabel,
  pickBriefingText,
  resolveBriefingLocale,
  type BriefingLocale
} from './pelago-delegation-briefing-copy'
import {
  parseDelegationDeliverables,
  type ParsedDelegationDeliverables
} from './pelago-delegation-deliverables'
import {
  collectDescendantDelegations,
  rollupSubtreeDeliverables,
  summarizeArtifactVerifications
} from './pelago-delegation-rollup'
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

export function delegationBriefingCardId(delegationId: string): string {
  const slug = delegationId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `directive-${slug || 'task'}`.slice(0, 80)
}

const clampText = (text: string, maxChars: number): string => {
  const trimmed = text.trim()
  return trimmed.length <= maxChars ? trimmed : `${trimmed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`
}

const escapeMdInline = (text: string): string =>
  text.replace(/[\r\n]+/g, ' ').replace(/[`*_[\]<>\\]/g, (ch) => `\\${ch}`).trim()

const isReworkingRoot = (root: PelagoDelegationRecord): boolean =>
  root.status === 'rejected' || (root.status === 'in_progress' && root.revisionCount > 0)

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

async function buildBriefingCardInput(
  root: PelagoDelegationRecord,
  allDescendants: readonly PelagoDelegationRecord[],
  botsById: ReadonlyMap<string, Bot>,
  locale: BriefingLocale,
  vaultSecrets: readonly string[],
  getArtifactSummaries?: (ids: readonly string[]) => Promise<readonly PelagoVerifiedArtifactSummary[]>
): Promise<ZtcCardUpsertInput> {
  const scrub = (raw: string) => scrubDirectToolText(raw, vaultSecrets)
  const t = (en: string, zh: string, zhHant: string) => pickBriefingText(locale, en, zh, zhHant)
  const assigneeName = scrub(botsById.get(root.assigneeBotId)?.name ?? root.assigneeBotId)
  const reworking = isReworkingRoot(root)
  const revisionEpoch =
    root.revisionCount > 0 ? (root.revisionStartedAt ?? root.updatedAt) : null
  const descendants =
    revisionEpoch !== null
      ? allDescendants.filter((d) => d.createdAt >= revisionEpoch || d.updatedAt >= revisionEpoch)
      : allDescendants

  const emptyDeliv: ParsedDelegationDeliverables = {
    artifactIds: [],
    deliverablePaths: [],
    fullReportPath: null,
    codeDelivery: null,
    codeDeliveries: []
  }
  const ownDeliverables = reworking ? emptyDeliv : parseDelegationDeliverables(root.resultJson)
  let deliverables = reworking
    ? emptyDeliv
    : rollupSubtreeDeliverables(ownDeliverables, descendants, { revisionStartedAt: revisionEpoch })
  if (!reworking && deliverables.artifactIds.length > 0 && getArtifactSummaries) {
    const summaries = await getArtifactSummaries(deliverables.artifactIds).catch(() => [])
    if (summaries.length > 0) {
      const agg = summarizeArtifactVerifications(summaries)
      deliverables = {
        ...deliverables,
        verification: {
          verdict: agg.verdict,
          groundedCount: agg.groundedCount,
          totalClaims: agg.totalClaims
        }
      }
    }
  }

  const files = [...new Set([...deliverables.deliverablePaths, ...(deliverables.fullReportPath ? [deliverables.fullReportPath] : [])])]
  const settledCount = descendants.filter((c) => SETTLED_CHILD_STATUSES.has(c.status)).length
  const blocks: ZtcCardBlock[] = []

  if (descendants.length > 0) {
    blocks.push({
      type: 'progress',
      id: 'subtasks-progress',
      items: [{ label: t('Subtask Progress', '子任务协同进度', '子任務協同進度'), value: settledCount, max: descendants.length, detail: `${settledCount}/${descendants.length}` }]
    })
  }

  const metrics: ZtcMetricItem[] = []
  if (descendants.length > 0) {
    metrics.push({ label: t('Subtasks', '协同子任务', '協同子任務'), value: `${settledCount}/${descendants.length}` })
  }
  const deliverableCount = files.length + deliverables.artifactIds.length
  if (deliverableCount > 0) {
    metrics.push({ label: t('Deliverables', '交付产物', '交付產物'), value: String(deliverableCount) })
  }
  if (deliverables.codeDeliveries.length > 0) {
    const totalAdded = deliverables.codeDeliveries.reduce((sum, c) => sum + c.addedLines, 0)
    const totalRemoved = deliverables.codeDeliveries.reduce((sum, c) => sum + c.removedLines, 0)
    const totalFiles = deliverables.codeDeliveries.reduce((sum, c) => sum + c.changedFileCount, 0)
    const primaryBranch = scrub(deliverables.codeDeliveries[0]!.branch)
    const branchDelta =
      deliverables.codeDeliveries.length > 1
        ? t(
            `${primaryBranch} (+${deliverables.codeDeliveries.length - 1})`,
            `${primaryBranch} 等 ${deliverables.codeDeliveries.length} 个分支`,
            `${primaryBranch} 等 ${deliverables.codeDeliveries.length} 個分支`
          )
        : primaryBranch
    metrics.push({
      label: t(`Code Diff (${totalFiles} files)`, `代码变更（${totalFiles} 文件）`, `程式碼變更（${totalFiles} 檔案）`),
      value: `+${totalAdded} / -${totalRemoved}`,
      delta: branchDelta.slice(0, 40)
    })
    const mergedCodes = deliverables.codeDeliveries.filter((c) => Boolean(c.mergedIntoBranch))
    if (mergedCodes.length > 0) {
      const targetName = scrub(mergedCodes[0]!.mergedIntoBranch!)
      metrics.push({
        label: t('Branch Status', '分支状态', '分支狀態'),
        value:
          mergedCodes.length === deliverables.codeDeliveries.length
            ? t(`Merged → ${targetName}`, `已合并回 ${targetName}`, `已合併回 ${targetName}`)
            : t(
                `${mergedCodes.length}/${deliverables.codeDeliveries.length} merged`,
                `已合并 ${mergedCodes.length}/${deliverables.codeDeliveries.length}`,
                `已合併 ${mergedCodes.length}/${deliverables.codeDeliveries.length}`
              )
      })
    }
    const allChecks = deliverables.codeDeliveries.flatMap((c) => c.checks)
    if (allChecks.length > 0) {
      const passedChecks = allChecks.filter((c) => c.exitCode === 0 && !c.timedOut).length
      metrics.push({
        label: t('Checks', '测试校验', '測試校驗'),
        value: `${passedChecks}/${allChecks.length} ${t('passed', '通过', '通過')}`
      })
    }
  }
  if (deliverables.verification) {
    metrics.push({
      label: t('Verification', '证据核验', '證據核驗'),
      value: `${deliverables.verification.groundedCount}/${deliverables.verification.totalClaims}`
    })
  }
  if (metrics.length > 0) {
    blocks.push({ type: 'metrics', id: 'directive-metrics', items: metrics.slice(0, 6) })
  }

  const mdParts: string[] = []
  if (reworking && root.feedback?.trim()) {
    mdParts.push(`${t('**Rework Feedback**: ', '**返工意见**：', '**返工意見**：')}${clampText(scrub(root.feedback), 600)}`)
  } else if (root.status === 'canceled' && root.feedback?.trim()) {
    mdParts.push(`${t('**Cancellation Note**: ', '**取消原因**：', '**取消原因**：')}${clampText(scrub(root.feedback), 600)}`)
  } else if ((root.status === 'submitted' || root.status === 'accepted') && root.summary?.trim()) {
    mdParts.push(clampText(scrub(root.summary), 1_800))
  } else if ((root.status === 'failed' || root.status === 'escalated' || root.status === 'stalled') && root.lastError?.trim()) {
    mdParts.push(`${t('**Blocker / Error**: ', '**异常说明**：', '**異常說明**：')}${clampText(scrub(root.lastError), 600)}`)
  } else if (root.body.trim()) {
    mdParts.push(clampText(scrub(root.body), 420))
  }

  if (descendants.length > 0) {
    const childLines = descendants.slice(0, 8).map((child) => {
      const subName = escapeMdInline(scrub(botsById.get(child.assigneeBotId)?.name ?? child.assigneeBotId))
      const label = childStatusLabel(child.status, locale)
      const childCode = parseDelegationDeliverables(child.resultJson).codeDelivery
      const codeTag = childCode
        ? ` · \`${scrub(childCode.branch).replaceAll('`', "'")}\` (+${childCode.addedLines}/-${childCode.removedLines})`
        : ''
      return `- **${subName}**（${label}）：${escapeMdInline(clampText(scrub(child.title), 80))}${codeTag}`
    })
    if (descendants.length > 8) {
      childLines.push(t(`- …and ${descendants.length - 8} more subtasks`, `- ……及其他 ${descendants.length - 8} 项子任务`, `- ……及其他 ${descendants.length - 8} 項子任務`))
    }
    mdParts.push(`${t('**Team Progress**', '**协同进展**', '**協同進展**')}\n${childLines.join('\n')}`)
  }

  if (files.length > 0) {
    const names = files.slice(0, 4).map((p) => `\`${scrub(basename(p)).replaceAll('`', "'")}\``).join(' · ')
    mdParts.push(t(`**Deliverables**: ${names}`, `**关联交付文件**：${names}`, `**關聯交付檔案**：${names}`))
  }
  if (mdParts.length > 0) {
    blocks.push({ type: 'markdown', id: 'directive-body', content: mdParts.join('\n\n') })
  }

  const safeTitle = clampText(scrub(root.title), 120)
  const actions = buildBriefingActions({
    root,
    assigneeName,
    safeTitle,
    primaryCode: deliverables.codeDelivery,
    codeDeliveries: deliverables.codeDeliveries,
    locale,
    scrub
  })

  const firstArtifactId = deliverables.artifactIds[0]
  return {
    cardId: delegationBriefingCardId(root.delegationId),
    ownerBotId: root.assigneeBotId,
    title: safeTitle,
    subtitle: clampText(buildBriefingSubtitle(root, assigneeName, settledCount, descendants.length, reworking, locale), 200),
    status: cardStatusForDelegation(root, deliverables.verification?.verdict),
    tags: ['directive', 'briefing'],
    blocks,
    actions,
    evidence: firstArtifactId
      ? { artifactId: firstArtifactId, verdict: deliverables.verification?.verdict ?? 'unverified', label: t('Evidence', '证据溯源', '證據溯源') }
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
    getArtifactSummaries?: (
      artifactIds: readonly string[]
    ) => Promise<readonly PelagoVerifiedArtifactSummary[]>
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
    if (!botsById.has(freshRoot.assigneeBotId)) {
      await deps.removeCard?.(freshRoot.assigneeBotId, cardId).catch(() => undefined)
      return
    }
    const [descendants, vaultSecrets] = await Promise.all([
      collectDescendantDelegations(deps.store, freshRoot.delegationId),
      deps.collectVaultSecrets ? deps.collectVaultSecrets().catch(() => []) : Promise.resolve([])
    ])
    const resolvedLocale = resolveBriefingLocale(
      resolveActiveOrgPreambleLocale(deps.readUiLanguage?.() ?? deps.uiLanguage ?? undefined)
    )
    const payload = await buildBriefingCardInput(
      freshRoot,
      descendants,
      botsById,
      resolvedLocale,
      vaultSecrets,
      deps.getArtifactSummaries
    )
    await deps.upsertCard(payload)
  })
}
