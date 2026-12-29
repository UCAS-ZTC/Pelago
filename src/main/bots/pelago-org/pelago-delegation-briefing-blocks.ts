// Block builders (progress, metrics, markdown) for Home Dashboard Executive Briefing Cards.
import { basename } from 'node:path'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { pelagoSystemNoteText } from '../../../shared/ztc-bots/pelago-system-note'
import type { ZtcCardBlock, ZtcMetricItem } from '../../../shared/ztc-cards/ztc-card-types'
import {
  childStatusLabel,
  pickBriefingText,
  type BriefingLocale
} from './pelago-delegation-briefing-copy'
import {
  parseDelegationDeliverables,
  type ParsedDelegationDeliverables
} from './pelago-delegation-deliverables'

export const clampBriefingText = (text: string, maxChars: number): string => {
  const trimmed = text.trim()
  return trimmed.length <= maxChars
    ? trimmed
    : `${trimmed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`
}

const escapeMdInline = (text: string): string =>
  text
    .replace(/[\r\n]+/g, ' ')
    .replace(/[`*_[\]<>\\]/g, (ch) => `\\${ch}`)
    .trim()

export function buildBriefingCardBlocks(args: {
  root: PelagoDelegationRecord
  descendants: readonly PelagoDelegationRecord[]
  botsById: ReadonlyMap<string, Bot>
  deliverables: ParsedDelegationDeliverables
  files: readonly string[]
  settledCount: number
  reworking: boolean
  locale: BriefingLocale
  scrub: (raw: string) => string
}): ZtcCardBlock[] {
  const { root, descendants, botsById, deliverables, files, settledCount, reworking, locale, scrub } =
    args
  const t = (en: string, zh: string, zhHant: string) => pickBriefingText(locale, en, zh, zhHant)
  const note = (raw: string): string => pelagoSystemNoteText(scrub(raw), locale)
  const blocks: ZtcCardBlock[] = []

  if (descendants.length > 0) {
    blocks.push({
      type: 'progress',
      id: 'subtasks-progress',
      items: [
        {
          label: t('Subtask Progress', '子任务协同进度', '子任務協同進度'),
          value: settledCount,
          max: descendants.length,
          detail: `${settledCount}/${descendants.length}`
        }
      ]
    })
  }

  const metrics: ZtcMetricItem[] = []
  if (descendants.length > 0) {
    metrics.push({
      label: t('Subtasks', '协同子任务', '協同子任務'),
      value: `${settledCount}/${descendants.length}`
    })
  }
  const deliverableCount = files.length + deliverables.artifactIds.length
  if (deliverableCount > 0) {
    metrics.push({
      label: t('Deliverables', '交付产物', '交付產物'),
      value: String(deliverableCount)
    })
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
      label: t(
        `Code Diff (${totalFiles} files)`,
        `代码变更（${totalFiles} 文件）`,
        `程式碼變更（${totalFiles} 檔案）`
      ),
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
    mdParts.push(
      `${t('**Rework Feedback**: ', '**返工意见**：', '**返工意見**：')}${clampBriefingText(note(root.feedback), 600)}`
    )
  } else if (root.status === 'canceled' && root.feedback?.trim()) {
    mdParts.push(
      `${t('**Cancellation Note**: ', '**取消原因**：', '**取消原因**：')}${clampBriefingText(note(root.feedback), 600)}`
    )
  } else if ((root.status === 'submitted' || root.status === 'accepted') && root.summary?.trim()) {
    mdParts.push(clampBriefingText(note(root.summary), 1_800))
  } else if (
    (root.status === 'failed' || root.status === 'escalated' || root.status === 'stalled') &&
    root.lastError?.trim()
  ) {
    mdParts.push(
      `${t('**Blocker / Error**: ', '**异常说明**：', '**異常說明**：')}${clampBriefingText(note(root.lastError), 600)}`
    )
  } else if (root.body.trim()) {
    mdParts.push(clampBriefingText(scrub(root.body), 420))
  }

  if (descendants.length > 0) {
    const childLines = descendants.slice(0, 8).map((child) => {
      const subName = escapeMdInline(
        scrub(botsById.get(child.assigneeBotId)?.name ?? child.assigneeBotId)
      )
      const label = childStatusLabel(child.status, locale)
      const childCode = parseDelegationDeliverables(child.resultJson).codeDelivery
      const codeTag = childCode
        ? ` · \`${scrub(childCode.branch).replaceAll('`', "'")}\` (+${childCode.addedLines}/-${childCode.removedLines})`
        : ''
      return `- **${subName}**（${label}）：${escapeMdInline(clampBriefingText(scrub(child.title), 80))}${codeTag}`
    })
    if (descendants.length > 8) {
      childLines.push(
        t(
          `- …and ${descendants.length - 8} more subtasks`,
          `- ……及其他 ${descendants.length - 8} 项子任务`,
          `- ……及其他 ${descendants.length - 8} 項子任務`
        )
      )
    }
    mdParts.push(`${t('**Team Progress**', '**协同进展**', '**協同進展**')}\n${childLines.join('\n')}`)
  }

  if (files.length > 0) {
    const names = files
      .slice(0, 4)
      .map((p) => `\`${scrub(basename(p)).replaceAll('`', "'")}\``)
      .join(' · ')
    mdParts.push(t(`**Deliverables**: ${names}`, `**关联交付文件**：${names}`, `**關聯交付檔案**：${names}`))
  }
  if (mdParts.length > 0) {
    blocks.push({ type: 'markdown', id: 'directive-body', content: mdParts.join('\n\n') })
  }
  return blocks
}
