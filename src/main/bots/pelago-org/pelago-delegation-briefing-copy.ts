// Trilingual (en / zh / zh-Hant) copy helpers for Home Executive Briefing Cards.
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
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
  assigned: ['In progress', '执行中', '執行中'],
  in_progress: ['In progress', '执行中', '執行中'],
  submitted: ['Reported', '已汇报', '已回報'],
  accepted: ['Accepted', '已验收', '已驗收'],
  rejected: ['Rework', '返工中', '返工中'],
  failed: ['Failed', '失败', '失敗'],
  escalated: ['Escalated', '已上报阻塞', '已上報阻塞'],
  stalled: ['Stalled', '超时停滞', '逾時停滯'],
  canceled: ['Canceled', '已取消', '已取消']
}

export function childStatusLabel(status: PelagoDelegationStatus, locale: BriefingLocale): string {
  const [en, zh, zhHant] = BRIEFING_CHILD_STATUS_LABELS[status]
  return pickBriefingText(locale, en, zh, zhHant)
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
          ` · ${settled}/${total} subtasks`,
          ` · 子任务 ${settled}/${total}`,
          ` · 子任務 ${settled}/${total}`
        )
      : ''
  const rev = `${root.revisionCount}/${root.maxRevisions}`
  if (reworking) {
    return pickBriefingText(
      locale,
      `Rework in progress (Rev ${rev}) · ${assigneeName}${childSuffix}`,
      `返工修订中（第 ${rev} 轮）· ${assigneeName}${childSuffix}`,
      `返工修訂中（第 ${rev} 輪）· ${assigneeName}${childSuffix}`
    )
  }
  const map: Record<PelagoDelegationStatus, readonly [string, string, string]> = {
    assigned: [
      `In progress · Coordinated by ${assigneeName}${childSuffix}`,
      `执行中 · ${assigneeName} 统筹推进${childSuffix}`,
      `執行中 · ${assigneeName} 統籌推進${childSuffix}`
    ],
    in_progress: [
      `In progress · Coordinated by ${assigneeName}${childSuffix}`,
      `执行中 · ${assigneeName} 统筹推进${childSuffix}`,
      `執行中 · ${assigneeName} 統籌推進${childSuffix}`
    ],
    rejected: [
      `Rework in progress (Rev ${rev}) · ${assigneeName}`,
      `返工修订中（第 ${rev} 轮）· ${assigneeName}`,
      `返工修訂中（第 ${rev} 輪）· ${assigneeName}`
    ],
    submitted: [
      `Ready for review · Delivered by ${assigneeName}${childSuffix}`,
      `待验收 · ${assigneeName} 已提交结论${childSuffix}`,
      `待驗收 · ${assigneeName} 已提交結論${childSuffix}`
    ],
    accepted: [
      `Accepted · Completed by ${assigneeName}${childSuffix}`,
      `已验收结单 · ${assigneeName}${childSuffix}`,
      `已驗收結單 · ${assigneeName}${childSuffix}`
    ],
    escalated: [
      `Needs attention · Escalated by ${assigneeName}`,
      `需关注 · ${assigneeName} 上报阻塞`,
      `需關注 · ${assigneeName} 上報阻塞`
    ],
    stalled: [
      'Needs attention · Delegation stalled',
      '需关注 · 任务停滞超时',
      '需關注 · 任務停滯逾時'
    ],
    failed: [`Failed · ${assigneeName}`, `执行失败 · ${assigneeName}`, `執行失敗 · ${assigneeName}`],
    canceled: [`Canceled · ${assigneeName}`, `已取消 · ${assigneeName}`, `已取消 · ${assigneeName}`]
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
        label: t('Accept Delivery', '验收交付', '驗收交付'),
        variant: activeCodes.length > 0 ? 'secondary' : 'default',
        kind: 'delegation_decision',
        delegationId: root.delegationId,
        decision: 'accept'
      },
      {
        id: 'reject-delegation',
        label: t('Request Rework', '打回返工', '退回返工'),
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
      `Please give a concise update on directive ${root.delegationId} ("${safeTitle}"), including risks and next steps.`,
      `请汇报监管任务 ${root.delegationId}（${safeTitle}）的最新进展、风险与下一步建议。`,
      `請回報監管任務 ${root.delegationId}（${safeTitle}）的最新進展、風險與下一步建議。`
    )
  })
  return actions
}
