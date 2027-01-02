// What an employee's change of the shared defaults touches: fields of the owner, or fields of the chief.
import {
  ZTC_SHARED_DEFAULTS_CHIEF_FIELDS,
  ZTC_SHARED_DEFAULTS_OWNER_FIELDS
} from '../../../shared/ztc-bots/ztc-shared-defaults-rights'
import { defaultsPatchTouchesPrivilegePolicy } from './ztc-shared-defaults-patch'

type Before = Parameters<typeof defaultsPatchTouchesPrivilegePolicy>[0]
type Patch = Parameters<typeof defaultsPatchTouchesPrivilegePolicy>[1]

function changes(before: Before, patch: Patch, field: keyof Patch & keyof Before): boolean {
  if (patch[field] === undefined) {
    return false
  }
  // Writing it at all marks it as chosen by hand, so even the same value is a change.
  return (
    field === 'toolEntranceEnabled' ||
    defaultsPatchTouchesPrivilegePolicy(before, { [field]: patch[field] })
  )
}

export function defaultsPatchRightsOfEmployee(
  before: Before,
  patch: Patch
): { touchesPrivilegePolicy: boolean; ownerOnlyFields: string[]; chiefOnly: boolean } {
  const ownerOnlyFields = ZTC_SHARED_DEFAULTS_OWNER_FIELDS.filter((field) =>
    changes(before, patch, field)
  )
  const chiefOnly = ZTC_SHARED_DEFAULTS_CHIEF_FIELDS.some((field) => changes(before, patch, field))
  const known: readonly string[] = [
    ...ZTC_SHARED_DEFAULTS_OWNER_FIELDS,
    ...ZTC_SHARED_DEFAULTS_CHIEF_FIELDS
  ]
  const others: Patch = Object.fromEntries(
    Object.entries(patch).filter(([field]) => !known.includes(field))
  )
  return {
    // A field added to the privilege rule later stays with the owner until it is listed.
    touchesPrivilegePolicy:
      ownerOnlyFields.length > 0 || defaultsPatchTouchesPrivilegePolicy(before, others),
    ownerOnlyFields,
    chiefOnly
  }
}
