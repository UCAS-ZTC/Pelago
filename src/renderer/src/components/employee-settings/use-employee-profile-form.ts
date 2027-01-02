// The Profile tab's form: what it shows, which reporting lines fit, and its own save.
import { useState } from 'react'
import { toast } from 'sonner'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import type { Bot } from '../../../../shared/bot-types'
import {
  resolveEffectiveManager,
  type EffectiveManagerResolution
} from '../../../../shared/ztc-bots/pelago-department-manager-resolution'
import { listSubtreeBotIds } from '../../../../shared/ztc-bots/pelago-org-tree'
import { validateBotOrgAssignment } from '../../../../shared/ztc-bots/pelago-org-tree-validation'
import {
  changedEmployeeProfile,
  type EmployeeProfile,
  type EmployeeProfileDraft,
  readEmployeeDrafts,
  savedEmployeeProfile,
  setEmployeeDrafts,
  useEmployeeDrafts
} from './employee-settings-drafts'
import { employeeOrgChanges, saveEmployeeOrg } from './employee-org-save'
import type { EmployeeSettingsOrg } from './use-employee-settings-org'

export type EmployeeProfileForm = {
  values: EmployeeProfile
  /** The reporting line shown; null is the automatic one. */
  managerBotId: string | null
  managerChoices: readonly Bot[]
  /** Who they would report to with the values shown. */
  effective: EffectiveManagerResolution
  dirty: boolean
  saving: boolean
  errors: readonly string[]
  change: (fields: EmployeeProfileDraft) => void
  save: () => Promise<void>
  discard: () => void
}

function orgErrorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

export function useEmployeeProfileForm(bot: Bot, org: EmployeeSettingsOrg): EmployeeProfileForm {
  const t = useTranslate()
  const draft = useEmployeeDrafts(bot).profile
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<readonly string[]>([])
  const saved = savedEmployeeProfile(bot)
  const values: EmployeeProfile = { ...saved, ...draft }
  const { role, departmentId } = values
  const { bots, departments } = org

  const below = new Set([bot.id, ...listSubtreeBotIds(bots, bot.id, departments)])
  const managerChoices = bots.filter(
    (candidate) =>
      !below.has(candidate.id) &&
      validateBotOrgAssignment(
        bots,
        bot.id,
        { role, departmentId, managerBotId: candidate.id },
        departments
      ).ok
  )
  const managerBotId = managerChoices.some((choice) => choice.id === values.managerBotId)
    ? values.managerBotId
    : null
  const changed = changedEmployeeProfile(draft, saved)

  const save = async (): Promise<void> => {
    if (changed.name !== undefined && !changed.name.trim()) {
      setErrors([t('pelago.employeeSettings.nameRequired', 'Enter a name.')])
      return
    }
    setSaving(true)
    setErrors([])
    const failed: string[] = []
    const kept: EmployeeProfileDraft = {}
    if (changed.name !== undefined) {
      try {
        await updateBot(bot, { name: changed.name.trim() })
      } catch (error) {
        kept.name = changed.name
        failed.push(
          t('pelago.employeeSettings.nameNotSaved', 'The name was not saved: {{reason}}', {
            reason: botErrorMessage(error)
          })
        )
      }
    }
    const orgChanges = employeeOrgChanges(changed, saved, managerBotId)
    if (orgChanges) {
      try {
        await saveEmployeeOrg(bot.id, orgChanges, departments, org.target)
      } catch (error) {
        const { name: _name, ...rest } = changed
        Object.assign(kept, rest)
        failed.push(
          t(
            'pelago.employeeSettings.orgNotSaved',
            'Position and reporting line were not saved: {{reason}}',
            {
              reason: orgErrorText(error, t('ztc.org.assignFailed', 'Failed to update org.'))
            }
          )
        )
      }
    }
    await org.refresh()
    setEmployeeDrafts(bot, { profile: kept })
    setErrors(failed)
    setSaving(false)
    if (failed.length === 0) {
      toast.success(t('ztc.org.edit.saved', 'Organization profile updated.'))
    }
  }

  return {
    values,
    managerBotId,
    managerChoices,
    effective: resolveEffectiveManager(
      { ...bot, org: { ...bot.org, role, departmentId, managerBotId } },
      bots,
      departments
    ),
    dirty: Object.keys(changed).length > 0,
    saving,
    errors,
    change: (fields) =>
      setEmployeeDrafts(bot, { profile: { ...readEmployeeDrafts(bot).profile, ...fields } }),
    save,
    discard: () => {
      setErrors([])
      setEmployeeDrafts(bot, { profile: {} })
    }
  }
}
