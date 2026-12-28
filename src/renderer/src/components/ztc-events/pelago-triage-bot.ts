// Picks the employee who should look into failures when a preset has to name one.
import type { Bot } from '../../../../shared/bot-types'
import { findChiefBot, normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { inferPelagoRoleToolPreset } from '../../../../shared/ztc-bots/pelago-role-tool-presets'

type TriageCandidate = Pick<Bot, 'id' | 'name' | 'agent' | 'paused' | 'org'>

/** System control, maintenance, fault, repair (simplified and traditional Chinese), and their English names. */
const SYSTEM_CARE_RE =
  /\b(?:system[-_\s]?control|sys[-_\s]?admin|sre|dev[-_\s]?ops|incident|troubleshoot\w*|reliability)\b|\u7cfb\u7edf\u63a7\u5236|\u7cfb\u7d71\u63a7\u5236|\u8fd0\u7ef4|\u7dad\u904b|\u6545\u969c|\u81ea\u6108|\u81ea\u7652/i

/** Failures need someone who can look into software; whoever was hired first may only write posts. */
export function pickTriageBot<T extends TriageCandidate>(bots: readonly T[]): T | null {
  const active = bots.filter((bot) => !bot.paused)
  const described = active.map((bot) => {
    const { title, department, role } = normalizeBotOrg(bot)
    return { bot, role, department, text: [bot.name, title, department].filter(Boolean).join(' ') }
  })
  return (
    described.find((entry) => SYSTEM_CARE_RE.test(entry.text))?.bot ??
    described.find(
      ({ role, department, text }) =>
        inferPelagoRoleToolPreset({ role, departmentName: department, name: text }) === 'engineering'
    )?.bot ??
    findChiefBot(active) ??
    active[0] ??
    null
  )
}
