// What the owner changes of a tool without touching its address or its key: the name, who may use it, and the text
// employees read. Only what was changed is sent, each kind to where it is kept.
import { upsertPelagoVaultEntry } from '@/components/settings/bots/ztc-shared/pelago-credential-vault-client'
import type { ForWhom } from '@/components/settings/bots/ztc-shared/company-tool/company-tool-form'
import { isForSomebody } from '@/components/settings/bots/ztc-shared/company-tool/company-tool-form'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  PELAGO_COMPANY_TOOL_SET_FACTS_METHOD,
  type PelagoCompanyToolFacts,
  type PelagoCompanyToolRow
} from '../../../../shared/ztc-bots/pelago-company-tool'
import type {
  PelagoCredentialVaultSummary,
  PelagoVaultUpsertInput
} from '../../../../shared/ztc-bots/pelago-credential-vault-schema'

export type ToolFacts = { name: string; forWhom: ForWhom; howToUse: string }
export type ToolFactsChange = Partial<ToolFacts>

/** Nobody is a choice of employees in which none is picked. */
export function forWhomOfRow({ forWhom }: Pick<PelagoCompanyToolRow, 'forWhom'>): ForWhom {
  switch (forWhom.who) {
    case 'everyone':
      return { who: 'everyone' }
    case 'nobody':
      return { who: 'employees', employeeIds: [] }
    case 'departments':
      return { who: 'departments', departmentIds: forWhom.ids }
    case 'employees':
      return { who: 'employees', employeeIds: forWhom.ids }
  }
}

export const toolFactsOf = (tool: PelagoCompanyToolRow): ToolFacts => ({
  name: tool.name,
  forWhom: forWhomOfRow(tool),
  howToUse: tool.howToUse ?? ''
})

const inOrder = (forWhom: ForWhom): string =>
  forWhom.who === 'departments'
    ? `departments ${forWhom.departmentIds.toSorted().join(' ')}`
    : forWhom.who === 'employees'
      ? `employees ${forWhom.employeeIds.toSorted().join(' ')}`
      : 'everyone'

export function changedToolFacts(before: ToolFacts, now: ToolFacts): ToolFactsChange {
  return {
    ...(now.name.trim() === before.name ? {} : { name: now.name.trim() }),
    ...(inOrder(now.forWhom) === inOrder(before.forWhom) ? {} : { forWhom: now.forWhom }),
    ...(now.howToUse.trim() === before.howToUse.trim() ? {} : { howToUse: now.howToUse.trim() })
  }
}

export const isToolFactsChangeValid = (change: ToolFactsChange): boolean =>
  change.name !== '' && (change.forWhom === undefined || isForSomebody(change.forWhom))

const visibilityOf = (
  forWhom: ForWhom
): Pick<PelagoVaultUpsertInput, 'visibility' | 'authorizedDepartmentIds' | 'authorizedBotIds'> =>
  forWhom.who === 'departments'
    ? { visibility: 'departments', authorizedDepartmentIds: forWhom.departmentIds }
    : forWhom.who === 'employees'
      ? { visibility: 'bots', authorizedBotIds: forWhom.employeeIds }
      : { visibility: 'all_bots' }

export async function saveToolFacts(
  tool: Pick<PelagoCompanyToolRow, 'id' | 'kind'>,
  entry: PelagoCredentialVaultSummary | null,
  { name, forWhom, howToUse }: ToolFactsChange
): Promise<void> {
  if (tool.kind === 'tool_server') {
    const facts: PelagoCompanyToolFacts = {
      id: tool.id,
      ...(name === undefined ? {} : { title: name }),
      ...(forWhom ? { forWhom } : {}),
      ...(howToUse === undefined ? {} : { howToUse })
    }
    await callRuntimeRpc(ownBotHost().target, PELAGO_COMPANY_TOOL_SET_FACTS_METHOD, facts)
    return
  }
  if (!entry) {
    throw new Error('This tool was removed meanwhile.')
  }
  await upsertPelagoVaultEntry({
    id: entry.id,
    label: name ?? entry.label,
    category: entry.category,
    serviceName: entry.serviceName,
    ...(howToUse === undefined ? {} : { howToUse: howToUse || null }),
    ...(forWhom ? visibilityOf(forWhom) : {})
  })
}
