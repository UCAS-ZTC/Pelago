// Trilingual (en / zh / zh-Hant) copy helpers for Home Executive Briefing Cards.
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { isDelegationToResume } from '../../../shared/ztc-bots/pelago-delegation-in-progress'
import { delegationReportReplacement } from '../../../shared/ztc-bots/pelago-delegation-correction'
import type { ZtcCardAction } from '../../../shared/ztc-cards/ztc-card-types'

export type BriefingLocale = 'en' | 'zh' | 'zh-Hant'

export function resolveBriefingLocale(rawLocale: string | undefined): BriefingLocale {
  const lower = (rawLocale ?? '').trim().toLowerCase()
  if (lower.startsWith('zh-hant') || lower.startsWith('zh-tw') || lower.startsWith('zh-hk')) {
    return 'zh-Hant'
  }
  if (lower.startsWith('zh')) {
    return 'zh'
  }
  return 'en'
}

export function pickBriefingText(
  locale: BriefingLocale,
  en: string,
  zh: string,
  zhHant: string
): string {
  return locale === 'zh-Hant' ? zhHant : locale === 'zh' ? zh : en
}

export const BRIEFING_CHILD_STATUS_LABELS: Record<
  PelagoDelegationStatus,
  readonly [en: string, zh: string, zhHant: string]
> = {
  assigned: ['In progress', '进行中', '進行中'],
  in_progress: ['In progress', '进行中', '進行中'],
  submitted: ['Reported', '已汇报', '已回報'],
  accepted: ['Accepted', '已验收', '已驗收'],
  rejected: ['Being changed', '修改中', '修改中'],
  failed: ['Failed', '失败', '失敗'],
  escalated: ['Asked for help', '已请上级协助', '已請上級協助'],
  stalled: ['No progress', '长时间无进展', '長時間無進展'],
  canceled: ['Canceled', '已终止', '已終止']
}

const TO_RESUME_LABEL = ['Waiting to resume', '待恢复', '待恢復'] as const

export function childStatusLabel(
  task: Pick<PelagoDelegationRecord, 'status' | 'liveProgress'>,
  locale: BriefingLocale
): string {
  const [en, zh, zhHant] = isDelegationToResume(task) ? TO_RESUME_LABEL : BRIEFING_CHILD_STATUS_LABELS[task.status]
  return pickBriefingText(locale, en, zh, zhHant)
}

function formatBriefingElapsed(ms: number | undefined, locale: BriefingLocale): string {
  if (ms === undefined || !Number.isFinite(ms)) { return '' }
  const mins = Math.max(0, Math.floor(ms / 60_000))
  if (mins < 1) { return pickBriefingText(locale, '<1m', '不足 1 分钟', '不足 1 分鐘') }
  if (mins < 60) { return pickBriefingText(locale, `${mins}m`, `${mins} 分钟`, `${mins} 分鐘`) }
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m > 0
    ? pickBriefingText(locale, `${h}h ${m}m`, `${h} 小时 ${m} 分钟`, `${h} 小時 ${m} 分鐘`)
    : pickBriefingText(locale, `${h}h`, `${h} 小时`, `${h} 小時`)
}

export function buildBriefingSubtitle(
  root: PelagoDelegationRecord,
  assigneeName: string,
  settled: number,
  total: number,
  reworking: boolean,
  locale: BriefingLocale
): string {
  const childSuffix =
    total > 0
      ? pickBriefingText(
          locale,
          ` · ${settled}/${total} smaller tasks done`,
          ` · 小任务完成 ${settled}/${total}`,
          ` · 小任務完成 ${settled}/${total}`
        )
      : ''
  const lp = root.liveProgress
  const elapsedLabel = formatBriefingElapsed(lp?.elapsedMs, locale)
  const elapsedSuffix = elapsedLabel ? ` · ${elapsedLabel}` : ''
  if (
    (root.status === 'assigned' || root.status === 'in_progress' || root.status === 'rejected') &&
    lp?.source === 'waiting_answer'
  ) {
    const who =
      lp.waitingOnName ??
      pickBriefingText(locale, 'you', '你', '你')
    const asker = lp.waitingBelowName ?? ''
    return pickBriefingText(
      locale,
      `In progress, ${asker ? `${asker} is ` : ''}waiting for ${who} to answer · ${assigneeName}${elapsedSuffix}`,
      `进行中，${asker}等${who}回答 · ${assigneeName}${elapsedSuffix}`,
      `進行中，${asker}等${who}回答 · ${assigneeName}${elapsedSuffix}`
    )
  }
  const isActive = root.status === 'assigned' || root.status === 'in_progress' || root.status === 'rejected'
  if (isActive && lp?.source === 'waiting_approval') {
    const approver = lp.waitingOnName ?? pickBriefingText(locale, 'your', '你', '你')
    const approval = pickBriefingText(
      locale,
      approver === 'your' ? 'waiting for your approval' : `waiting for ${approver} to approve`,
      `等${approver}审批`,
      `等${approver}審批`
    )
    const asker = lp.waitingBelowName ?? ''
    return pickBriefingText(
      locale,
      `In progress, ${asker ? `${asker} is ` : ''}${approval} · ${assigneeName}${elapsedSuffix}`,
      `进行中，${asker}${approval} · ${assigneeName}${elapsedSuffix}`,
      `進行中，${asker}${approval} · ${assigneeName}${elapsedSuffix}`
    )
  }
  if (isDelegationToResume(root)) {
    return `${childStatusLabel(root, locale)} · ${assigneeName}${childSuffix}${elapsedSuffix}`
  }
  const rev = root.revisionCount
  if (reworking) {
    return pickBriefingText(
      locale,
      `Being changed (round ${rev}) · ${assigneeName}${childSuffix}${elapsedSuffix}`,
      `退回修改中（第 ${rev} 次）· ${assigneeName}${childSuffix}${elapsedSuffix}`,
      `退回修改中（第 ${rev} 次）· ${assigneeName}${childSuffix}${elapsedSuffix}`
    )
  }
  const map: Record<PelagoDelegationStatus, readonly [string, string, string]> = {
    assigned: [
      `In progress · ${assigneeName}${childSuffix}${elapsedSuffix}`,
      `进行中 · ${assigneeName}${childSuffix}${elapsedSuffix}`,
      `進行中 · ${assigneeName}${childSuffix}${elapsedSuffix}`
    ],
    in_progress: [
      `In progress · ${assigneeName}${childSuffix}${elapsedSuffix}`,
      `进行中 · ${assigneeName}${childSuffix}${elapsedSuffix}`,
      `進行中 · ${assigneeName}${childSuffix}${elapsedSuffix}`
    ],
    rejected: [
      `Being changed (round ${rev}) · ${assigneeName}${elapsedSuffix}`,
      `退回修改中（第 ${rev} 次）· ${assigneeName}${elapsedSuffix}`,
      `退回修改中（第 ${rev} 次）· ${assigneeName}${elapsedSuffix}`
    ],
    submitted: [
      `Waiting for your review · ${assigneeName} has reported${childSuffix}`,
      `待你验收 · ${assigneeName}已汇报${childSuffix}`,
      `待你驗收 · ${assigneeName}已回報${childSuffix}`
    ],
    accepted: [
      `Accepted · Completed by ${assigneeName}${childSuffix}`,
      `已验收 · ${assigneeName}${childSuffix}`,
      `已驗收 · ${assigneeName}${childSuffix}`
    ],
    escalated: [
      `Needs a look · ${assigneeName} asks for help`,
      `需要留意 · ${assigneeName}请求协助`,
      `需要留意 · ${assigneeName}請求協助`
    ],
    stalled: [
      `Needs a look · ${assigneeName} has made no progress for a while`,
      `需要留意 · ${assigneeName}长时间无进展`,
      `需要留意 · ${assigneeName}長時間無進展`
    ],
    failed: [`Failed · ${assigneeName}`, `执行失败 · ${assigneeName}`, `執行失敗 · ${assigneeName}`],
    canceled: [`Canceled · ${assigneeName}`, `已终止 · ${assigneeName}`, `已終止 · ${assigneeName}`]
  }
  const [en, zh, zhHant] = map[root.status]
  return pickBriefingText(locale, en, zh, zhHant)
}

export function buildBriefingActions(input: {
  root: PelagoDelegationRecord
  assigneeName: string
  safeTitle: string
  primaryCode?: {
    worktreeId: string
    repoId?: string
    branch: string
    baseRef?: string
    mergedIntoBranch?: string
    worktreeRemoved?: boolean
  } | null
  codeDeliveries?: readonly {
    worktreeId: string
    repoId?: string
    branch: string
    baseRef?: string
    mergedIntoBranch?: string
    worktreeRemoved?: boolean
  }[]
  locale: BriefingLocale
  scrub: (s: string) => string
}): ZtcCardAction[] {
  const { root, assigneeName, safeTitle, locale, scrub } = input
  const t = (en: string, zh: string, zhHant: string) => pickBriefingText(locale, en, zh, zhHant)
  const allCodes =
    input.codeDeliveries && input.codeDeliveries.length > 0
      ? input.codeDeliveries
      : input.primaryCode
        ? [input.primaryCode]
        : []
  const activeCodes = allCodes.filter((cd) => !cd.mergedIntoBranch && !cd.worktreeRemoved)
  const actions: ZtcCardAction[] = []
  const standing = delegationReportReplacement(root)
  for (let i = 0; i < Math.min(3, activeCodes.length); i += 1) {
    const cd = activeCodes[i]!
    const safeBranch = scrub(cd.branch).slice(0, 180)
    const shortBranch = safeBranch.length > 26 ? `${safeBranch.slice(0, 25)}…` : safeBranch
    actions.push({
      id: i === 0 ? 'review-code-engineering' : `review-code-engineering-${i + 1}`,
      label:
        activeCodes.length > 1
          ? t(
              `Review ${shortBranch}`,
              `评审 ${shortBranch}`,
              `評審 ${shortBranch}`
            )
          : t('Review in Engineering', '在工程模式评审改动', '在工程模式評審改動'),
      variant: i === 0 ? 'default' : 'outline',
      kind: 'review_worktree',
      worktreeId: cd.worktreeId,
      ...(cd.repoId ? { repoId: cd.repoId } : {}),
      branch: safeBranch,
      ...(cd.baseRef ? { baseRef: scrub(cd.baseRef).slice(0, 180) } : {}),
      botId: root.assigneeBotId
    })
  }
  if (root.status === 'submitted') {
    actions.push(
      {
        id: 'accept-delegation',
        label: t('Accept', '验收通过', '驗收通過'),
        variant: activeCodes.length > 0 ? 'secondary' : 'default',
        kind: 'delegation_decision',
        delegationId: root.delegationId,
        decision: 'accept',
        // The click accepts the report this card shows, not one that came in since.
        ...(standing
          ? { payload: { reportVersion: standing.version, correctedAt: standing.replacedAt } }
          : {})
      },
      {
        id: 'reject-delegation',
        label: t('Ask for changes', '退回修改', '退回修改'),
        variant: 'outline',
        kind: 'delegation_decision',
        delegationId: root.delegationId,
        decision: 'reject'
      }
    )
  }
  actions.push({
    id: 'follow-up',
    label: t(`Follow up with ${assigneeName}`, `追问${assigneeName}`, `追問${assigneeName}`),
    variant: 'outline',
    kind: 'ask_bot',
    botId: root.assigneeBotId,
    prompt: t(
      `How is the task "${safeTitle}" going? Tell me the progress, the risks and what comes next.`,
      `「${safeTitle}」这个任务做得怎么样了？请说说进展、风险和下一步。`,
      `「${safeTitle}」這個任務做得怎麼樣了？請說說進展、風險和下一步。`
    )
  })
  return actions
}
