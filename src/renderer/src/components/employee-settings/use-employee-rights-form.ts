// The Permissions tab's switches: changed first, saved together, and only these.
import { useState } from 'react'
import { toast } from 'sonner'
import { assignPelagoBotOrg } from '@/components/pelago-org/pelago-org-client'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import { effectiveBotAuthority } from '../../../../shared/ztc-bots/pelago-org-authority'
import type { PelagoBotAuthority } from '../../../../shared/ztc-bots/pelago-org-schema'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import {
  changedEmployeeRights,
  employeeRightsToSave,
  readEmployeeDrafts,
  setEmployeeDrafts,
  useEmployeeDrafts
} from './employee-settings-drafts'
import type { EmployeeSettingsOrg } from './use-employee-settings-org'

export type EmployeeRightsForm = {
  isOn: (key: keyof PelagoBotAuthority) => boolean
  set: (key: keyof PelagoBotAuthority, on: boolean) => void
  dirty: boolean
  saving: boolean
  errors: readonly string[]
  save: () => Promise<void>
  discard: () => void
}

export function useEmployeeRightsForm(bot: Bot, org: EmployeeSettingsOrg): EmployeeRightsForm {
  const t = useTranslate()
  const draft = useEmployeeDrafts(bot).rights
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<readonly string[]>([])
  const { role, authority } = normalizeBotOrg(bot)
  const fromPosition = effectiveBotAuthority({ org: { role } }, org.policy)
  const changed = changedEmployeeRights(draft, authority)

  const save = async (): Promise<void> => {
    setSaving(true)
    setErrors([])
    try {
      await assignPelagoBotOrg(
        { botId: bot.id, authority: employeeRightsToSave(changed, authority) },
        org.target
      )
      await org.refresh()
      setEmployeeDrafts(bot, { rights: {} })
      toast.success(t('ztc.org.edit.saved', 'Organization profile updated.'))
    } catch (error) {
      setErrors([
        t('pelago.employeeSettings.rightsNotSaved', 'The permissions were not saved: {{reason}}', {
          reason:
            error instanceof Error && error.message
              ? error.message
              : t('ztc.org.assignFailed', 'Failed to update org.')
        })
      ])
    }
    setSaving(false)
  }

  return {
    isOn: (key) => {
      const choice = draft[key] === undefined ? authority[key] : draft[key]
      return choice ?? fromPosition[key]
    },
    set: (key, on) =>
      setEmployeeDrafts(bot, {
        rights: {
          ...readEmployeeDrafts(bot).rights,
          [key]: on === fromPosition[key] ? null : on
        }
      }),
    dirty: Object.keys(changed).length > 0,
    saving,
    errors,
    save,
    discard: () => {
      setErrors([])
      setEmployeeDrafts(bot, { rights: {} })
    }
  }
}
