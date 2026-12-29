// Localized help, pairing outcome, and briefing formatters for IM Bridge commands.
import type {
  PelagoDigestPeriod,
  PelagoOperatingDigestStats
} from '../../shared/ztc-bots/pelago-operating-digest'
import { digestNumberLines } from '../../shared/ztc-bots/pelago-operating-digest-format'
import { pelagoDigestLabels } from '../../shared/ztc-bots/pelago-operating-digest-words'
import type { PelagoOperatingDigestMode } from '../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { ImPairingVerifyOutcome } from './im-bridge-pairing-store'

export function formatImHelpText(locale: 'en' | 'zh' | 'zh-Hant' = 'en'): string {
  if (locale === 'zh') {
    return [
      '**Pelago 远程指挥指令**',
      '- `/status` — 查看员工在线状态与待审批数（零 Token）',
      '- `/briefing [daily|weekly] [ai|fast]`（别名 `/digest`）— 每日或每周简报（加 `ai` 由 AI 写总结，加 `fast` 只统计数字）',
      '- `/approvals` — 列出并重推待处理治理审批与工具审批卡片',
      '- `/approve <screenAskId>` / `/deny <id|screenAskId>` — 凭精确 ScreenAskID 批准或拒绝待处理审批',
      '- `/to <员工>` — 切换默认对话员工（如 `/to $chief`）',
      '- `/stop [员工]` — 中止指定员工正在进行的回复',
      '- `/model [员工] [模型]` — 查看或切换员工模型',
      '- `/pipeline [list|run <id>|status|pause|resume|approve <id>|reject <id>|cancel]` — 查看和控制工作流程',
      '- `@<员工> <消息>` — 单次指定员工发言（不改变 `/to` 默认目标）',
      '- `/help` — 显示本指令帮助'
    ].join('\n')
  }
  if (locale === 'zh-Hant') {
    return [
      '**Pelago 遠端指揮指令**',
      '- `/status` — 查看員工在線狀態與待審批數（零 Token）',
      '- `/briefing [daily|weekly] [ai|fast]`（別名 `/digest`）— 每日或每週簡報（加 `ai` 由 AI 寫總結，加 `fast` 只統計數字）',
      '- `/approvals` — 列出並重推待處理治理審批與工具審批卡片',
      '- `/approve <screenAskId>` / `/deny <id|screenAskId>` — 憑精確 ScreenAskID 批准或拒絕待處理審批',
      '- `/to <員工>` — 切換預設對話員工（如 `/to $chief`）',
      '- `/stop [員工]` — 中止指定員工正在進行的回覆',
      '- `/model [員工] [模型]` — 查看或切換員工模型',
      '- `/pipeline [list|run <id>|status|pause|resume|approve <id>|reject <id>|cancel]` — 檢視和控制工作流程',
      '- `@<員工> <訊息>` — 單次指定員工發言（不改變 `/to` 預設目標）',
      '- `/help` — 顯示本指令說明'
    ].join('\n')
  }
  return [
    '**Pelago Remote Control Commands**',
    '- `/status` — Company employees, working states & pending approvals (0-token)',
    '- `/briefing [daily|weekly] [ai|fast]` (alias `/digest`) — Daily or weekly briefing (`ai`: with a summary by AI, `fast`: counts only)',
    '- `/approvals` — List pending governance proposals & tool approvals',
    '- `/approve <screenAskId>` / `/deny <id|screenAskId>` — Approve (with exact ScreenAskID) or deny a pending approval',
    '- `/to <bot>` — Switch default target employee (e.g. `/to $chief`)',
    '- `/stop [bot]` — Cancel the active turn on a target employee',
    '- `/model [bot] [spec]` — Inspect or switch employee model (e.g. `claude`, `pelago-direct`, `deepseek/deepseek-chat`)',
    '- `/pipeline [list|run <id> [key=value ...]|status|pause|resume|approve <id>|reject <id>|cancel]` — See and control workflows',
    '- `@<bot> <message>` — Send one message directly to an employee without changing `/to`',
    '- `/help` — Show this command reference'
  ].join('\n')
}

export function formatImPairingOutcome(
  outcome: ImPairingVerifyOutcome,
  locale: 'en' | 'zh' | 'zh-Hant' = 'en'
): {
  replyText: string
  markdown?: boolean
} {
  if (outcome.status === 'paired') {
    return {
      markdown: true,
      replyText:
        locale === 'zh'
          ? '**Pelago 配对成功。** 已绑定当前 1 对 1 私聊为桌面端所有者，发送 `/help` 查看可用指令。'
          : locale === 'zh-Hant'
            ? '**Pelago 配對成功。** 已綁定目前 1 對 1 私訊為桌面端擁有者，傳送 `/help` 查看可用指令。'
            : '**Pelago paired successfully.** Only your 1-on-1 DM is bound as the desktop owner. Send `/help` to see available commands.'
    }
  }
  if (outcome.status === 'locked') {
    return {
      replyText:
        locale === 'zh'
          ? '连续输错次数过多，配对码已失效。请在 Pelago 桌面端重新生成 6 位配对码。'
          : locale === 'zh-Hant'
            ? '連續輸錯次數過多，配對碼已失效。請在 Pelago 桌面端重新產生 6 位配對碼。'
            : 'Pairing code invalidated after too many failed attempts. Generate a new 6-digit code in Pelago Desktop.'
    }
  }
  if (outcome.status === 'expired' || outcome.status === 'no_active_code') {
    return {
      replyText:
        locale === 'zh'
          ? '未找到有效配对码或配对码已过期，请在 Pelago 桌面端点击「生成 6 位配对码」。'
          : locale === 'zh-Hant'
            ? '未找到有效配對碼或配對碼已過期，請在 Pelago 桌面端點擊「產生 6 位配對碼」。'
            : 'No active pairing code found or code expired. Click "Generate 6-digit code" in Pelago Desktop.'
    }
  }
  if (outcome.status === 'invalid_sender' || outcome.status === 'group_rejected') {
    return {
      replyText:
        locale === 'zh'
          ? '仅支持在机器人 1 对 1 私聊中进行配对。'
          : locale === 'zh-Hant'
            ? '僅支援在機器人 1 對 1 私訊中進行配對。'
            : 'Pairing is only allowed in a 1-on-1 direct message with the bot.'
    }
  }
  return {
    replyText:
      locale === 'zh'
        ? `配对码无效（剩余 ${outcome.attemptsRemaining} 次机会）。`
        : locale === 'zh-Hant'
          ? `配對碼無效（剩餘 ${outcome.attemptsRemaining} 次機會）。`
          : `Invalid pairing code (${outcome.attemptsRemaining} attempts remaining).`
  }
}

export function parseImBriefingArgs(args: readonly string[]): {
  period: PelagoDigestPeriod
  modeOverride?: PelagoOperatingDigestMode
} {
  const tokens = args.map((a) => a.toLowerCase())
  const period: PelagoDigestPeriod = tokens.some((t) => t === 'weekly' || t === 'week')
    ? 'weekly'
    : 'daily'
  const modeOverride: PelagoOperatingDigestMode | undefined = tokens.some(
    (t) => t === 'fast' || t === 'zero' || t === '0' || t === 'quick' || t === 'counts'
  )
    ? 'zero_token'
    : tokens.some((t) => t === 'ai' || t === 'exec' || t === 'executive')
      ? 'ai'
      : undefined
  return { period, ...(modeOverride ? { modeOverride } : {}) }
}

export function formatImBriefingReply(
  period: PelagoDigestPeriod,
  stats: PelagoOperatingDigestStats,
  degraded: boolean,
  locale: 'en' | 'zh' | 'zh-Hant' = 'en'
): string {
  const labels = pelagoDigestLabels(locale)
  return [
    `**${period === 'weekly' ? labels.weeklyNumbers : labels.dailyNumbers}**`,
    '',
    ...digestNumberLines(stats, labels),
    ...(degraded ? ['', labels.partlyUnread] : [])
  ].join('\n')
}
