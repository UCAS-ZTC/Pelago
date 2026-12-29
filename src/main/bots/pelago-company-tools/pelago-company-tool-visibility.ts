import type { PelagoCompanyToolDraft } from '../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoVaultUpsertInput } from '../../../shared/ztc-bots/pelago-credential-vault-schema'

/** Who may use an entry of the vault, in its own words. */
export function vaultVisibility(
  forWhom: PelagoCompanyToolDraft['forWhom']
): Pick<PelagoVaultUpsertInput, 'visibility' | 'authorizedDepartmentIds' | 'authorizedBotIds'> {
  switch (forWhom.who) {
    case 'everyone':
      return { visibility: 'all_bots' }
    case 'departments':
      return { visibility: 'departments', authorizedDepartmentIds: forWhom.departmentIds }
    case 'employees':
      return { visibility: 'bots', authorizedBotIds: forWhom.employeeIds }
  }
}
