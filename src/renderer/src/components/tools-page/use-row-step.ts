// The one thing that helps with a tool as it stands now: shown in its row and, with the reason, in its drawer.
import { useTranslate } from '@/i18n/use-translate'
import type {
  CompanyToolsRow,
  LoginToolsRow,
  OnlineToolsRow,
  ToolsRow
} from './tools-list-rows'

export type RowSteps = {
  open: (row: ToolsRow) => void
  test: (row: CompanyToolsRow | OnlineToolsRow) => void
  remove: (row: CompanyToolsRow | LoginToolsRow) => void
  trust: (row: CompanyToolsRow) => void
  signIn: (row: CompanyToolsRow) => void
  /** The form in which its address and key are changed. */
  editKey: (row: CompanyToolsRow) => void
  review: (proposalId: string) => void
}

export function useRowStep(row: ToolsRow, steps: RowSteps): { label: string; run: () => void } | null {
  const t = useTranslate()
  const test = { label: t('pelago.tools.retry', 'Retry'), run: () => row.is !== 'login' && steps.test(row) }
  if (row.is === 'login') {
    return null
  }
  if (row.is === 'online') {
    return row.service.state === 'fails' ? test : null
  }
  const { tool, request, entry } = row
  const proposalId = tool.proposalId ?? request?.proposalId
  if (proposalId) {
    return {
      label: t('pelago.companyTool.table.review', 'Look and confirm'),
      run: () => steps.review(proposalId)
    }
  }
  if (tool.state === 'not_tried') {
    return { label: t('pelago.tools.test', 'Test'), run: test.run }
  }
  if (tool.state !== 'fails') {
    return null
  }
  switch (tool.problem) {
    case 'secret_missing':
    case 'secret_refused':
      return { label: t('pelago.tools.enterKey', 'Enter key'), run: () => steps.editKey(row) }
    case 'sign_in_needed':
      return { label: t('pelago.tools.signInNow', 'Sign in'), run: () => steps.signIn(row) }
    case 'identity_changed':
      return entry?.computer
        ? { label: t('pelago.tools.trust', 'Trust again'), run: () => steps.trust(row) }
        : test
    case 'network_blocked':
    case 'program_missing':
    case 'folder_missing':
    case 'address_refused':
      // Trying again changes nothing before its settings do.
      return { label: t('pelago.tools.edit', 'Edit'), run: () => steps.editKey(row) }
    default:
      return test
  }
}
