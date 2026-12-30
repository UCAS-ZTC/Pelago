// Why a tool could not be saved. The host names the field in words meant for employees; the owner reads these.
import type { Translate } from '@/i18n/use-translate'
import { formatPelagoVaultError } from '../pelago-credential-vault-errors'

const SAME = /^"same": .*?"(.*)"$/

/** The name of the tool that is there already, when that is why it was refused. */
export const sameToolOf = (error: unknown): string | null =>
  SAME.exec(error instanceof Error ? error.message.trim() : '')?.[1] ?? null

const FIELD = /"([a-zA-Z]+)(?:\.[^"]*)?": /

export function companyToolRefusal(error: unknown, t: Translate): string {
  const same = sameToolOf(error)
  if (same !== null) {
    return t(
      'pelago.companyTool.refused.same',
      '\u201c{{name}}\u201d has the same address and is in the table already. Change it there, or add this one as well.',
      { name: same }
    )
  }
  const message = error instanceof Error ? error.message : ''
  switch (FIELD.exec(message)?.[1]) {
    case 'address':
      return t(
        'pelago.companyTool.refused.address',
        'Check the address: it has to be complete, start with https:// and hold no password.'
      )
    case 'host':
    case 'port':
    case 'user':
      return t('pelago.companyTool.refused.server', 'Check the address, the port and the account of the server.')
    case 'secretRef':
    case 'passphraseRef':
    case 'signIn':
      return t('pelago.companyTool.refused.secret', 'The password or key is missing or does not fit. Enter it again.')
    case 'howToUse':
    case 'name':
      return t(
        'pelago.companyTool.refused.words',
        'Something that looks like a password stands in the name or under \u201cHow to use it\u201d. Employees read that; take it out.'
      )
    case 'run':
      return t(
        'pelago.companyTool.refused.run',
        'Something in these settings looks like a password that was not recognized. Fill it in yourself, or leave it to an employee.'
      )
    case 'id':
      return t('pelago.companyTool.refused.gone', 'This tool was removed meanwhile. Add it again.')
    default:
      return formatPelagoVaultError(
        error,
        t,
        t('pelago.companyTool.saveFailed', 'It could not be saved.')
      )
  }
}
