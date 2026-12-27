// Pure opt-in eligibility, localized starter guideline, and idempotent quick-init helper for Team Ops Baseline.
import { normalizeOperatingDigestSchedule } from './pelago-operating-digest-schedule'
import type { PelagoOperatingDigestScheduleInput } from './ztc-shared-defaults-schema'
import { isDefaultZtcSharedSoul, normalizeSharedSeedLocale } from './ztc-shared-seed-templates'

export const TEAM_OPS_QUICK_INIT_DAILY_SCHEDULE: Readonly<PelagoOperatingDigestScheduleInput> = {
  dailyEnabled: true,
  dailyTime: '09:00',
  weeklyEnabled: false,
  catchUpMissed: true,
  pinGenerated: true
}

/**
 * Strictly opt-in eligibility: true ONLY when shared global instructions are still the untouched default
 * placeholder AND all scheduled executive briefings (daily & weekly) are still turned OFF.
 */
export function isTeamOpsQuickInitEligible(input: {
  soul: string | null | undefined
  schedule: PelagoOperatingDigestScheduleInput | null | undefined
}): boolean {
  if (!isDefaultZtcSharedSoul(input.soul)) {
    return false
  }
  const normalized = normalizeOperatingDigestSchedule(input.schedule)
  return !normalized.dailyEnabled && !normalized.weeklyEnabled
}

/** Reviewable, editable starter company operating guideline with HEARTBEAT_OK quiet-briefing discipline. */
export function buildStarterOperatingGuideline(locale?: string | null): string {
  const resolved = normalizeSharedSeedLocale(locale)
  if (resolved === 'zh') {
    return [
      '# 团队运营基线指南',
      '',
      '## 沟通与汇报原则',
      '- 结论先行：优先给出可执行的结论、关键风险和下一步动作，再补充必要细节。',
      '- 证据可追溯：所有事实陈述须附带准确文件路径、链接或命令输出，不凭空猜测。',
      '- 静默巡检防打扰：定时汇报与例行巡检若无须创始人决策的新变化，请仅回复 `HEARTBEAT_OK`，避免制造噪音。',
      '',
      '## 协作与权限边界',
      '- 遵循最小权限原则：只调用当前任务必需的工具与外部系统，遇到缺失信息或高风险变更主动升级确认。',
      '- 共享记忆 hygiene：只将长期有效的业务决策、偏好和复盘结论写入共享记忆，保持精简清晰。',
      ''
    ].join('\n')
  }
  if (resolved === 'zh-Hant') {
    return [
      '# 團隊營運基線指南',
      '',
      '## 溝通與回報原則',
      '- 結論先行：優先給出可執行的結論、關鍵風險與下一步動作，再補充必要細節。',
      '- 證據可追溯：所有事實陳述須附帶準確檔案路徑、連結或命令輸出，不憑空猜測。',
      '- 靜默巡檢防打擾：定時簡報與例行巡檢若無須創辦人決策的新變化，請僅回覆 `HEARTBEAT_OK`，避免製造噪音。',
      '',
      '## 協作與權限邊界',
      '- 遵循最小權限原則：僅呼叫目前任務必需的工具與外部系統，遇到缺失資訊或高風險變更主動升級確認。',
      '- 共享記憶維護：僅將長期有效的業務決策、偏好與覆盤結論寫入共享記憶，保持精簡清晰。',
      ''
    ].join('\n')
  }
  return [
    '# Company Operating Baseline',
    '',
    '## Communication & Reporting',
    '- Lead with the conclusion, key risks, and concrete next steps before supporting details.',
    '- Ground factual claims in exact file paths, links, or command output rather than guessing.',
    '- Quiet patrol discipline: if a scheduled briefing or routine check finds nothing requiring founder attention, reply with `HEARTBEAT_OK` so the briefing stays noise-free.',
    '',
    '## Collaboration & Least Privilege',
    '- Use only the tools and external connectors needed for the current task; escalate blockers or high-risk changes clearly.',
    '- Shared memory hygiene: record durable decisions, preferences, and verified lessons while keeping entries concise.',
    ''
  ].join('\n')
}

export type TeamOpsQuickInitApplyResult =
  | {
      applied: true
      soulText: string
      schedule: PelagoOperatingDigestScheduleInput
    }
  | {
      applied: false
      reason: 'already_configured'
    }

/** Idempotent opt-in initializer: never overwrites customized shared SOUL.md or already-enabled briefings. */
export async function applyTeamOpsQuickInit(deps: {
  soul: string | null | undefined
  soulSignature?: string
  schedule: PelagoOperatingDigestScheduleInput | null | undefined
  locale?: string | null
  saveSoul: (text: string, expectedSignature?: string) => Promise<void>
  saveSchedule: (schedule: PelagoOperatingDigestScheduleInput) => Promise<void>
}): Promise<TeamOpsQuickInitApplyResult> {
  if (!isTeamOpsQuickInitEligible({ soul: deps.soul, schedule: deps.schedule })) {
    return { applied: false, reason: 'already_configured' }
  }
  const soulText = buildStarterOperatingGuideline(deps.locale)
  await deps.saveSoul(soulText, deps.soulSignature)
  const schedule = { ...TEAM_OPS_QUICK_INIT_DAILY_SCHEDULE }
  await deps.saveSchedule(schedule)
  return { applied: true, soulText, schedule }
}
