// Where a tool stands, in words: the state, and for one that fails what is wrong and what to do about it.
import type { Translate } from '@/i18n/use-translate'
import type {
  PelagoCompanyToolKind,
  PelagoCompanyToolProblem,
  PelagoCompanyToolRow,
  PelagoCompanyToolSource,
  PelagoCompanyToolState
} from '../../../../shared/ztc-bots/pelago-company-tool'

export function toolStateWords(state: PelagoCompanyToolState, t: Translate): string {
  switch (state) {
    case 'waiting_for_owner':
      return t('pelago.companyTool.state.waiting', 'Waiting for your yes')
    case 'trying':
      return t('pelago.companyTool.state.trying', 'Being tried')
    case 'starting':
      return t('pelago.companyTool.state.starting', 'Still starting')
    case 'works':
      return t('pelago.companyTool.state.works', 'Works')
    case 'fails':
      return t('pelago.companyTool.state.fails', 'Does not work')
    case 'not_tried':
      return t('pelago.companyTool.state.notTried', 'Not tried yet')
    case 'off':
      return t('pelago.companyTool.state.off', 'Switched off')
  }
}

export type ToolProblemWords = { what: string; todo: string }

export function toolProblemWords(
  problem: PelagoCompanyToolProblem,
  kind: PelagoCompanyToolKind,
  t: Translate
): ToolProblemWords {
  const isServer = kind === 'computer'
  switch (problem) {
    case 'unreachable':
      return {
        what: t('pelago.companyTool.why.unreachable', 'It cannot be reached.'),
        todo: isServer
          ? t('pelago.companyTool.todo.unreachableServer', 'The server may be switched off, or the address is wrong.')
          : t('pelago.companyTool.todo.unreachable', 'Check the address and your internet connection.')
      }
    case 'secret_refused':
      return isServer
        ? {
            what: t('pelago.companyTool.why.passwordRefused', 'The password or key is not right.'),
            todo: t('pelago.companyTool.todo.passwordRefused', 'Enter another one.')
          }
        : {
            what: t('pelago.companyTool.why.keyRefused', 'The key is not accepted.'),
            todo: t('pelago.companyTool.todo.keyRefused', 'It may have expired. Enter another one.')
          }
    case 'secret_missing':
      return {
        what: t('pelago.companyTool.why.missing', 'The password or key is missing.'),
        todo: t('pelago.companyTool.todo.missing', 'Enter it once.')
      }
    case 'identity_changed':
      return {
        what: t('pelago.companyTool.why.identity', 'Another server answers than before.'),
        todo: t(
          'pelago.companyTool.todo.identity',
          'If you reinstalled it, trust it again. If not, somebody may be standing in between; the password was not sent.'
        )
      }
    case 'timed_out':
      return {
        what: t('pelago.companyTool.why.timedOut', 'It did not answer in time.'),
        todo: t('pelago.companyTool.todo.timedOut', 'Try it again in a while.')
      }
    case 'does_not_start':
      return {
        what: t('pelago.companyTool.why.noStart', 'It does not start.'),
        todo: t('pelago.companyTool.todo.noStart', 'See the message under Details, or ask an employee to look at it.')
      }
    case 'sign_in_needed':
      return {
        what: t('pelago.companyTool.why.signIn', 'It needs you to sign in.'),
        todo: t('pelago.companyTool.todo.signIn', 'Sign in once in your browser. Employees can use it afterwards.')
      }
    case 'not_running':
      return {
        what: t('pelago.companyTool.why.notRunning', 'The program is not open on this computer.'),
        todo: t('pelago.companyTool.todo.notRunning', 'Open it and it connects by itself.')
      }
    case 'network_blocked':
      return {
        what: t('pelago.companyTool.why.netBlocked', 'Its address is on this computer or in your private network.'),
        todo: t(
          'pelago.companyTool.todo.netBlocked',
          'Turn on “Allow private / LAN network access” in its settings and save.'
        )
      }
    case 'program_missing':
      return {
        what: t('pelago.companyTool.why.noProgram', 'Its program was not found on this computer.'),
        todo: t('pelago.companyTool.todo.noProgram', 'Install the program, or correct the command.')
      }
    case 'folder_missing':
      return {
        what: t('pelago.companyTool.why.noFolder', 'The folder it starts in is missing or may not be used.'),
        todo: t('pelago.companyTool.todo.noFolder', 'Choose another folder in its settings.')
      }
    case 'address_refused':
      return {
        what: t('pelago.companyTool.why.badAddress', 'Its address cannot be used.'),
        todo: t('pelago.companyTool.todo.badAddress', 'Enter another address.')
      }
    case 'other':
      return {
        what: t('pelago.companyTool.why.other', 'Something went wrong.'),
        todo: t('pelago.companyTool.todo.other', 'See the message under Details.')
      }
  }
}

/** Which tools are missing from the list because their store could not be read. */
export function unreadToolsWords(unread: readonly PelagoCompanyToolSource[], t: Translate): string {
  return unread
    .map((source) =>
      source === 'tool_servers'
        ? t('pelago.tools.unread.services', 'Tool services could not be read.')
        : source === 'vault'
          ? t('pelago.tools.unread.vault', 'Web services and servers could not be read.')
          : t('pelago.tools.unread.requests', 'Requests of employees could not be read.')
    )
    .join(' ')
}

export function toolUsersWords(forWhom: PelagoCompanyToolRow['forWhom'], t: Translate): string {
  switch (forWhom.who) {
    case 'everyone':
      return t('pelago.vault.aclAllProxy', 'All employees')
    case 'nobody':
      return t('pelago.companyTool.nobody', 'Nobody yet')
    default:
      return forWhom.names.join(', ')
  }
}
