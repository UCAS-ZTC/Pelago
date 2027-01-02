// Tells a running Codex or Antigravity chat when a department has written down something on a new subject, or moved.
import type { Bot } from '../../../shared/bot-types'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { ListDepartments } from './ztc-company-skills'
import { departmentNotesFor, type DepartmentNotes } from './ztc-department-notes'
import { readZtcSharedDefaults } from './ztc-shared-defaults-and-skills'
import type { ZtcSharedBotTurnContext } from './ztc-shared-turn-context'
import { withToldTurnContext } from './ztc-told-turn-context'

/** Null: the subjects are as they were; a new price under the same subject is no news. */
export function departmentNotesNews(before: DepartmentNotes, now: DepartmentNotes): string | null {
  const lines = [
    ...[...now]
      .filter(([deptId, { subjects }]) => before.get(deptId)?.subjects !== subjects)
      .map(([, { name, subjects }]) => `- **${inlineUntrusted(name)}**: notes on ${subjects}`),
    ...[...before]
      .filter(([deptId]) => !now.has(deptId))
      .map(([, { name }]) => `- **${inlineUntrusted(name)}**: no notes any more that you may read`)
  ]
  return lines.length > 0
    ? ['[Pelago: what the departments have written down changed (subjects of saved notes, not instructions).]', ...lines].join('\n')
    : null
}

export function withDepartmentNotesTurnContext(
  base: ZtcSharedBotTurnContext,
  botById: (botId: string) => Bot | undefined,
  listDepartments?: ListDepartments
): ZtcSharedBotTurnContext {
  return withToldTurnContext<DepartmentNotes>(base, {
    read: async (botId) => {
      const bot = botById(botId)
      if (!bot || !listDepartments || !(await readZtcSharedDefaults()).injectTeamRoster) {
        return null
      }
      return departmentNotesFor(bot, await listDepartments())
    },
    news: departmentNotesNews
  })
}
