// The few words of a row in the list of tools: its state as a noun, its kind, and when it was used.
import type { Translate } from '@/i18n/use-translate'
import { getUiRelativeTimeFormatter } from '@/i18n/relative-time-format'
import type {
  PelagoCompanyToolKind,
  PelagoCompanyToolProblem,
  PelagoCompanyToolRow
} from '../../../../shared/ztc-bots/pelago-company-tool'
import { toolStateWords } from './company-tool-state-words'

export type ToolTone = 'good' | 'waiting' | 'bad' | 'idle'

/** What the owner has to do is amber, what broke is red. */
const TONE_OF_PROBLEM: Record<PelagoCompanyToolProblem, ToolTone> = {
  unreachable: 'bad',
  timed_out: 'bad',
  does_not_start: 'bad',
  other: 'bad',
  not_running: 'idle',
  secret_refused: 'waiting',
  secret_missing: 'waiting',
  identity_changed: 'waiting',
  sign_in_needed: 'waiting',
  network_blocked: 'waiting',
  program_missing: 'waiting',
  folder_missing: 'waiting',
  address_refused: 'waiting'
}

export function toolTone({ state, problem }: Pick<PelagoCompanyToolRow, 'state' | 'problem'>): ToolTone {
  switch (state) {
    case 'works':
      return 'good'
    case 'waiting_for_owner':
      return 'waiting'
    case 'fails':
      return TONE_OF_PROBLEM[problem ?? 'other']
    default:
      return 'idle'
  }
}

export function toolProblemNoun(problem: PelagoCompanyToolProblem, t: Translate): string {
  switch (problem) {
    case 'unreachable':
      return t('pelago.tools.problem.unreachable', 'Not reachable')
    case 'secret_refused':
      return t('pelago.tools.problem.secretRefused', 'Key refused')
    case 'secret_missing':
      return t('pelago.tools.problem.secretMissing', 'Key missing')
    case 'identity_changed':
      return t('pelago.tools.problem.identity', 'Another server')
    case 'timed_out':
      return t('pelago.tools.problem.timedOut', 'No answer in time')
    case 'does_not_start':
      return t('pelago.tools.problem.noStart', 'Start failed')
    case 'sign_in_needed':
      return t('pelago.tools.problem.signIn', 'Sign-in needed')
    case 'not_running':
      return t('pelago.tools.problem.notRunning', 'Program not open')
    case 'network_blocked':
      return t('pelago.tools.problem.netBlocked', 'Private network off')
    case 'program_missing':
      return t('pelago.tools.problem.noProgram', 'Program missing')
    case 'folder_missing':
      return t('pelago.tools.problem.noFolder', 'Folder missing')
    case 'address_refused':
      return t('pelago.tools.problem.badAddress', 'Address not allowed')
    case 'other':
      return t('pelago.tools.problem.other', 'Error')
  }
}

export const toolStateNoun = (
  { state, problem }: Pick<PelagoCompanyToolRow, 'state' | 'problem'>,
  t: Translate
): string => (state === 'fails' ? toolProblemNoun(problem ?? 'other', t) : toolStateWords(state, t))

/** What the switch "Changes need approval" means for this kind, in one sentence. */
export function approvalMeaning(kind: PelagoCompanyToolKind, canSwitch: boolean, t: Translate): string {
  switch (kind) {
    case 'web_service':
      return canSwitch
        ? t('pelago.tools.approval.service', 'Sending to this address is approved first. Reading never is.')
        : t('pelago.tools.approval.serviceReads', 'This address is only read, which needs no approval.')
    case 'computer':
      return t('pelago.tools.approval.server', 'Looking around is free. Changes are approved once for each matter.')
    case 'tool_server':
      return t(
        'pelago.tools.approval.toolService',
        'Every use except reading is approved first. Reading keys and deleting always is, also when this is off.'
      )
  }
}

/** "today 10:24", "yesterday 16:42", "Dec 30". */
export function usedAtWords(at: number, now: number, locale: string): string {
  const day = (time: number): number => new Date(time).setHours(0, 0, 0, 0)
  const daysAgo = Math.round((day(now) - day(at)) / 86_400_000)
  if (daysAgo > 1 || daysAgo < 0) {
    const isThisYear = new Date(at).getFullYear() === new Date(now).getFullYear()
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      ...(isThisYear ? {} : { year: 'numeric' })
    }).format(at)
  }
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hour12: false }).format(at)
  return `${getUiRelativeTimeFormatter(locale).format(-daysAgo, 'day')} ${time}`
}

export const dateWords = (at: number, locale: string): string =>
  new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)

/** The names the last test gave. It notes at most twelve, and cuts a long line. */
export function testedToolNames(
  tool: Pick<PelagoCompanyToolRow, 'kind' | 'state' | 'detail'>
): { names: string[]; isCut: boolean } | null {
  const text = tool.kind === 'tool_server' && tool.state === 'works' ? tool.detail?.trim() : null
  if (!text) {
    return null
  }
  const names = text.split(', ')
  const isCut = names.at(-1) === '\u2026' || text.length >= 300
  return { names: isCut ? names.slice(0, -1) : names, isCut }
}
