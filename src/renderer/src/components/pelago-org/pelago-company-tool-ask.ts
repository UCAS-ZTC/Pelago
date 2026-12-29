// The request to save a tool for the company, as every list of things to decide words it.
import { companyToolFacts, companyToolKindWords } from '@/lib/company-tool/company-tool-words'
import type { Translate } from '@/i18n/use-translate'
import {
  PELAGO_COMPANY_TOOL_ACTION,
  readCompanyToolRequest,
  type PelagoCompanyToolRequest
} from '../../../../shared/ztc-bots/pelago-company-tool-request'

export type CompanyToolAsk = {
  request: PelagoCompanyToolRequest
  headline: string
  /** What it is and where, in one line. */
  brief: string
  approve: string
  reject: string
  approvedToast: string
  rejectedToast: string
}

/** Null for every other request. */
export function companyToolAsk(
  proposal: { action: string; payloadJson?: string | null },
  t: Translate
): CompanyToolAsk | null {
  const request =
    proposal.action === PELAGO_COMPANY_TOOL_ACTION
      ? readCompanyToolRequest(proposal.payloadJson)
      : null
  if (!request) {
    return null
  }
  const { draft, changes } = request
  return {
    request,
    headline: changes
      ? t('pelago.companyTool.sheet.changeTitle', 'Change the tool “{{name}}” of the company?', {
          name: changes.name
        })
      : t('pelago.companyTool.sheet.title', 'Let the company use “{{name}}”?', { name: draft.name }),
    brief: [
      companyToolKindWords(draft.kind, t),
      companyToolFacts(draft, t, request.command)[0]?.value
    ]
      .filter(Boolean)
      .join(' \u00b7 '),
    approve: t('pelago.companyTool.sheet.approve', 'Agree and try it once'),
    reject: t('pelago.companyTool.sheet.reject', 'No'),
    approvedToast: t('pelago.companyTool.sheet.approvedToast', 'Agreed. It is being saved and tried.'),
    rejectedToast: t('pelago.companyTool.sheet.rejectedToast', 'Nothing was saved.')
  }
}
