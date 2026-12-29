// Who may use the tool, with the picker the saved accounts use.
import type { Bot } from '../../../../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../../../../shared/ztc-bots/pelago-department-schema'
import { PelagoCredentialVaultAclPicker } from '../PelagoCredentialVaultAclPicker'
import type { ForWhom } from './company-tool-form'

const toggled = (ids: readonly string[], id: string): string[] =>
  ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id]

export function CompanyToolWho({
  value,
  departments,
  bots,
  onChange
}: {
  value: ForWhom
  departments: readonly PelagoDepartmentRecord[]
  bots: readonly Bot[]
  onChange: (value: ForWhom) => void
}): React.JSX.Element {
  const departmentIds = value.who === 'departments' ? value.departmentIds : []
  const employeeIds = value.who === 'employees' ? value.employeeIds : []
  return (
    <PelagoCredentialVaultAclPicker
      withoutPrivate
      visibility={
        value.who === 'departments' ? 'departments' : value.who === 'employees' ? 'bots' : 'all_bots'
      }
      departments={departments}
      bots={bots}
      deptIds={departmentIds}
      botIds={employeeIds}
      onVisibilityChange={(next) =>
        onChange(
          next === 'departments'
            ? { who: 'departments', departmentIds: [] }
            : next === 'bots'
              ? { who: 'employees', employeeIds: [] }
              : { who: 'everyone' }
        )
      }
      onToggleDept={(id) =>
        onChange({ who: 'departments', departmentIds: toggled(departmentIds, id) })
      }
      onToggleBot={(id) => onChange({ who: 'employees', employeeIds: toggled(employeeIds, id) })}
    />
  )
}
