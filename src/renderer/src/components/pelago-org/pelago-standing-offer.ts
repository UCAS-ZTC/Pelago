// Plain-language parsing and wording for standing offers on approval sheets and rows of the permission record.
import type { Translate } from '@/i18n/use-translate'
import { parsePelagoApprovalPayload, type PelagoApprovalRequestInput } from '../../../../shared/ztc-bots/pelago-approval-request-kind'
import { PelagoVaultStandingCallSchema } from '../../../../shared/ztc-bots/pelago-credential-vault-calls'
import {
  PelagoStandingWhatSchema,
  type PelagoStandingOffer,
  type PelagoStandingPermission
} from '../../../../shared/ztc-bots/pelago-standing-permission'

export type ApprovalStandingChoice = {
  scope: 'for_good' | 'address'
  confirmMessage: string
}

export function parsePelagoStandingOffer(raw: unknown): PelagoStandingOffer | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null
  }
  const rec = raw as Record<string, unknown>
  const parsedWhat = PelagoStandingWhatSchema.safeParse(rec.what)
  if (!parsedWhat.success) {
    return null
  }
  if (rec.bot === null) {
    return { bot: null, what: parsedWhat.data }
  }
  if (!rec.bot || typeof rec.bot !== 'object' || Array.isArray(rec.bot)) {
    return null
  }
  const botRec = rec.bot as Record<string, unknown>
  const id = typeof botRec.id === 'string' ? botRec.id.trim() : ''
  const name = typeof botRec.name === 'string' ? botRec.name.trim() : ''
  if (!id || !name) {
    return null
  }
  return { bot: { id, name }, what: parsedWhat.data }
}

export function describeStandingOfferConfirm(offer: PelagoStandingOffer, t: Translate): string {
  const { bot, what } = offer
  if (what.kind === 'work') {
    return bot
      ? t(
          'pelago.standing.confirmWorkBot',
          'From now on, {{name}} can run commands and scripts in their own folder without asking. Sending things out, installing software, reading passwords, and deletes that cannot be undone still ask you, and so does work right after reading an outside web page or email.',
          { name: bot.name }
        )
      : t(
          'pelago.standing.confirmWorkAll',
          'From now on, all employees can run commands and scripts in their own folders without asking. Sending things out, installing software, reading passwords, and deletes that cannot be undone still ask you, and so does work right after reading an outside web page or email.'
        )
  }
  if (bot) {
    return what.tool !== null
      ? t(
          'pelago.standing.confirmToolBotOne',
          'From now on, {{name}} can use “{{tool}}” in “{{server}}” without asking.',
          { name: bot.name, server: what.serverName, tool: what.tool }
        )
      : t(
          'pelago.standing.confirmToolBotServer',
          'From now on, {{name}} can use “{{server}}” without asking. What the tool itself marks as deleting still asks you.',
          { name: bot.name, server: what.serverName }
        )
  }
  return what.tool !== null
    ? t(
        'pelago.standing.confirmToolAllOne',
        'From now on, all employees can use “{{tool}}” in “{{server}}” without asking.',
        { server: what.serverName, tool: what.tool }
      )
    : t(
        'pelago.standing.confirmToolAllServer',
        'From now on, all employees can use “{{server}}” without asking. What the tool itself marks as deleting still asks you.',
        { server: what.serverName }
      )
}

/** Unified "do not ask about this again" choice for a sheet, covering both `offer` and legacy service `standingCall`. */
export function approvalStandingChoice(
  proposal: Pick<PelagoApprovalRequestInput, 'payloadJson'>,
  t: Translate
): ApprovalStandingChoice | null {
  const payload = parsePelagoApprovalPayload(proposal.payloadJson)
  if (!payload) {
    return null
  }
  const offer = parsePelagoStandingOffer(payload.offer)
  if (offer) {
    return { scope: 'for_good', confirmMessage: describeStandingOfferConfirm(offer, t) }
  }
  const call = PelagoVaultStandingCallSchema.safeParse(payload.standingCall).data
  if (call) {
    return {
      scope: 'address',
      confirmMessage: t(
        'pelago.standing.confirmService',
        'From now on, employees who may use this key can send to {{address}} ({{method}}) without asking. You can take it back anytime.',
        call
      )
    }
  }
  return null
}

/** One line of the permission record: who may do what, and the same in two parts for the table. */
export function describeStandingPermission(
  item: PelagoStandingPermission,
  t: Translate
): { who: string; what: string; content: string; scope: string } {
  const { what } = item
  const who = item.bot?.name ?? t('pelago.standing.whoAll', 'All employees')
  // A saved service or server stays closed to employees it was not given to.
  const whoMayUse = item.bot?.name ?? t('pelago.standing.whoMayUse', 'Employees with access')
  switch (what.kind) {
    case 'work':
      return {
        who,
        what: t('pelago.standing.whatWork', 'Run commands and scripts in their own folder'),
        content: t('pelago.standing.contentWork', 'Run commands and scripts'),
        scope: t('pelago.standing.scopeWork', 'Own folder')
      }
    case 'tool':
      return {
        who,
        what:
          what.tool !== null
            ? t('pelago.standing.whatToolOne', 'Use “{{tool}}” in “{{server}}”', {
                server: what.serverName,
                tool: what.tool
              })
            : t('pelago.standing.whatToolServer', 'Use any tool in “{{server}}”', {
                server: what.serverName
              }),
        content:
          what.tool !== null
            ? t('pelago.standing.contentToolOne', 'Use “{{tool}}”', { tool: what.tool })
            : t(
                'pelago.standing.contentToolServer',
                'Use everything except deleting and reading keys'
              ),
        scope: t('pelago.standing.scopeTool', 'External tool “{{server}}”', {
          server: what.serverName
        })
      }
    case 'service':
      return {
        who: whoMayUse,
        what: t('pelago.standing.whatService', 'Call “{{name}}” ({{address}})', {
          name: what.name,
          address: what.address
        }),
        content: t('pelago.standing.contentService', 'Call “{{name}}”', { name: what.name }),
        scope: what.address
      }
    case 'server':
      return {
        who: whoMayUse,
        what: t('pelago.standing.whatServer', 'Work on server “{{name}}”', {
          name: what.name
        }),
        content: t('pelago.standing.contentServer', 'Change the server'),
        scope: t('pelago.standing.scopeServer', 'Server “{{name}}”', { name: what.name })
      }
  }
}
