// Unsaved edits of an employee's Profile and Permissions: only the touched fields, so a change made elsewhere shows in
// every other field. Kept outside the view, so a tab switch or a closed window part loses nothing.
import { useSyncExternalStore } from 'react'
import { botRefKey, type BotRef } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoBotAuthority, PelagoOrgRole } from '../../../../shared/ztc-bots/pelago-org-schema'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'

export type EmployeeProfile = {
  name: string
  role: PelagoOrgRole
  level: string
  title: string
  departmentId: string | null
  /** What their department is called while they are in none of the company's. */
  department: string
  managerBotId: string | null
}

export type EmployeeProfileDraft = Partial<EmployeeProfile>

/** Per switch: the owner's own choice, or null for what the position gives. */
export type EmployeeRightsDraft = Partial<Record<keyof PelagoBotAuthority, boolean | null>>

type EmployeeDrafts = { profile: EmployeeProfileDraft; rights: EmployeeRightsDraft }

const NO_DRAFTS: EmployeeDrafts = { profile: {}, rights: {} }
const draftsByBot = new Map<string, EmployeeDrafts>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function readEmployeeDrafts(bot: BotRef): EmployeeDrafts {
  return draftsByBot.get(botRefKey(bot)) ?? NO_DRAFTS
}

export function useEmployeeDrafts(bot: BotRef): EmployeeDrafts {
  const read = (): EmployeeDrafts => readEmployeeDrafts(bot)
  return useSyncExternalStore(subscribe, read, read)
}

/** Replaces the named drafts of this employee; `{}` forgets one. */
export function setEmployeeDrafts(bot: BotRef, next: Partial<EmployeeDrafts>): void {
  const drafts = { ...readEmployeeDrafts(bot), ...next }
  if (Object.keys(drafts.profile).length + Object.keys(drafts.rights).length > 0) {
    draftsByBot.set(botRefKey(bot), drafts)
  } else {
    draftsByBot.delete(botRefKey(bot))
  }
  listeners.forEach((listener) => listener())
}

export function savedEmployeeProfile(bot: Pick<Bot, 'name' | 'org'>): EmployeeProfile {
  const org = normalizeBotOrg(bot)
  return {
    name: bot.name,
    role: org.role,
    level: org.level ?? '',
    title: org.title ?? '',
    departmentId: org.departmentId,
    department: org.department ?? '',
    managerBotId: org.managerBotId
  }
}

/** The touched fields that really differ from what is saved; spaces around a text are no change. */
export function changedEmployeeProfile(
  draft: EmployeeProfileDraft,
  saved: EmployeeProfile
): EmployeeProfileDraft {
  const changed: EmployeeProfileDraft = {}
  if (draft.name !== undefined && draft.name.trim() !== saved.name.trim()) {
    changed.name = draft.name
  }
  if (draft.role !== undefined && draft.role !== saved.role) {
    changed.role = draft.role
  }
  if (draft.level !== undefined && draft.level.trim() !== saved.level) {
    changed.level = draft.level
  }
  if (draft.title !== undefined && draft.title.trim() !== saved.title) {
    changed.title = draft.title
  }
  // The head of the company has neither.
  if ((draft.role ?? saved.role) !== 'chief') {
    if (draft.departmentId !== undefined && draft.departmentId !== saved.departmentId) {
      changed.departmentId = draft.departmentId
    } else if (
      saved.departmentId === null &&
      draft.department !== undefined &&
      draft.department.trim() !== saved.department
    ) {
      changed.department = draft.department
    }
    if (draft.managerBotId !== undefined && draft.managerBotId !== saved.managerBotId) {
      changed.managerBotId = draft.managerBotId
    }
  }
  return changed
}

export function changedEmployeeRights(
  draft: EmployeeRightsDraft,
  saved: PelagoBotAuthority
): EmployeeRightsDraft {
  const changed: EmployeeRightsDraft = {}
  for (const { key } of EMPLOYEE_RIGHTS) {
    const choice = draft[key]
    if (choice !== undefined && choice !== (saved[key] ?? null)) {
      changed[key] = choice
    }
  }
  return changed
}

/** What is saved with the changed switches over it; null when nothing is set apart from the position. */
export function employeeRightsToSave(
  changed: EmployeeRightsDraft,
  saved: PelagoBotAuthority
): PelagoBotAuthority | null {
  const next: PelagoBotAuthority = {}
  for (const { key } of EMPLOYEE_RIGHTS) {
    const choice = changed[key] === undefined ? saved[key] : changed[key]
    if (choice !== undefined && choice !== null) {
      next[key] = choice
    }
  }
  return Object.keys(next).length > 0 ? next : null
}

export const EMPLOYEE_RIGHTS: readonly {
  key: keyof PelagoBotAuthority
  labelKey: string
  fallback: string
}[] = [
  {
    key: 'contactOwner',
    labelKey: 'ztc.org.edit.authContactOwner',
    fallback: 'Turn to you directly (others go through their manager)'
  },
  {
    key: 'manageSharedHub',
    labelKey: 'ztc.org.edit.authManageSharedHub',
    fallback: 'Change what all employees share (instructions, defaults, memory)'
  },
  {
    key: 'manageEventRules',
    labelKey: 'ztc.org.edit.authManageEventRules',
    fallback: 'Change the rules in Event Links'
  },
  {
    key: 'manageSubordinates',
    labelKey: 'ztc.org.edit.authManageSubordinates',
    fallback: 'Set up their team members and give them tasks'
  },
  {
    key: 'allowShellEventRules',
    labelKey: 'ztc.org.edit.authAllowShell',
    fallback: 'Create rules that run commands on this computer'
  },
  {
    key: 'allowAutoCreateSubordinates',
    labelKey: 'ztc.org.edit.authAllowAutoCreate',
    fallback: 'Hire new team members without asking'
  }
]
