// Why a pasted text is no tool as it stands, and what to do with it.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoUnreadReason } from '../../../../shared/ztc-bots/pelago-tool-reading'

export const ONLINE_SERVICE_NAMES = { jira: 'Jira', linear: 'Linear', gitea: 'Gitea' } as const

/** `contactName`: who can look at it instead of the owner; null: nobody. */
export function unreadReasonWords(
  why: PelagoUnreadReason,
  contactName: string | null,
  t: Translate
): string {
  switch (why.is) {
    case 'project_page':
      return contactName
        ? t(
            'pelago.tools.reading.projectPage',
            'This is the page of a project, not a tool. {{name}} can install the program and register it.',
            { name: contactName }
          )
        : t('pelago.tools.reading.projectPageAlone', 'This is the page of a project, not a tool.')
    case 'online_service':
      return t('pelago.tools.reading.onlineService', 'This is an address of {{name}}, an online service.', {
        name: ONLINE_SERVICE_NAMES[why.service]
      })
    case 'needs_address':
      return t('pelago.tools.reading.needsAddress', 'A key without an address. Add the address it is for.')
    case 'unsupported':
      switch (why.what) {
        case 'sse':
          return t('pelago.tools.reading.sse', 'Tool services that use SSE are not supported.')
        case 'variable':
          return t(
            'pelago.tools.reading.variable',
            'The settings take a value from the environment (${NAME}). Put the value itself there.'
          )
        case 'own_sign_in':
          return t('pelago.tools.reading.ownSignIn', 'Tool services with a sign-in client of their own are not supported.')
        case 'toml':
          return t('pelago.tools.reading.toml', 'Settings in the TOML format of Codex are not supported. Paste the JSON format or the start command.')
      }
  }
}
