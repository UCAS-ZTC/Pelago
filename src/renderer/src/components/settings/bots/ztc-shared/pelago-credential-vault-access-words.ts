// Who may use a saved entry, as its card says it.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoCredentialVaultSummary } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'

function namesOf(ids: readonly string[], nameById: ReadonlyMap<string, string>): string {
  const shown = ids.slice(0, 2).map((id) => nameById.get(id) ?? id)
  return ids.length > shown.length ? `${shown.join(', ')} +${ids.length - shown.length}` : shown.join(', ')
}

export function vaultAccessWords(
  entry: PelagoCredentialVaultSummary,
  names: { deptNameById: ReadonlyMap<string, string>; botNameById: ReadonlyMap<string, string> },
  t: Translate
): { isShared: boolean; text: string } {
  const isUsable = Boolean(
    entry.computer || entry.toolServer || (entry.proxy?.enabled && entry.proxy.allowedHosts.length > 0)
  )
  if (entry.visibility === 'all_bots') {
    return {
      isShared: true,
      text: isUsable
        ? t('pelago.vault.aclAllProxy', 'All employees')
        : t('pelago.vault.aclAll', 'Name only \u00b7 all employees')
    }
  }
  if (entry.visibility === 'departments' && entry.authorizedDepartmentIds.length > 0) {
    const shown = { names: namesOf(entry.authorizedDepartmentIds, names.deptNameById) }
    return {
      isShared: true,
      text: isUsable
        ? t('pelago.vault.aclDeptsProxy', 'Allowed \u00b7 {{names}}', shown)
        : t('pelago.vault.aclDepts', 'Name only \u00b7 {{names}}', shown)
    }
  }
  if (entry.visibility === 'bots' && entry.authorizedBotIds.length > 0) {
    const shown = { names: namesOf(entry.authorizedBotIds, names.botNameById) }
    return {
      isShared: true,
      text: isUsable
        ? t('pelago.vault.aclBotsProxy', 'Allowed \u00b7 {{names}}', shown)
        : t('pelago.vault.aclBots', 'Name only \u00b7 {{names}}', shown)
    }
  }
  return { isShared: false, text: t('pelago.vault.aclOwnerOnly', 'Private') }
}
