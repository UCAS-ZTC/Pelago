// Plain-language 4-line IM Bridge card builder for proposals carrying host-inferred boundary metadata.
import { formatApprovalFourLinesForLocale } from '../../shared/ztc-bots/pelago-approval-boundary-copy'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { ImApprovalCardAction, ImRenderedCardPayload } from './im-bridge-card-renderers'
import { sanitizeImInlineText } from './im-bridge-command-format'
import type { ImBridgeLocale, ImCardCopy } from './im-bridge-i18n'

/** Builds a scrubbed 4-line IM card for boundary-classified proposals, or null for legacy proposals. */
export function buildImBoundaryGovernanceCard(input: {
  proposalId: string
  actor: string
  payload: Record<string, unknown> | null
  secrets: readonly string[]
  locale?: ImBridgeLocale
  copy: ImCardCopy
  isIrreversible: boolean
  resolvedBanner?: string
  desktopOnly?: boolean
  awaitingRetryNote?: boolean
  isHumanApproval: boolean
  actions?: readonly ImApprovalCardAction[]
}): ImRenderedCardPayload | null {
  const four = formatApprovalFourLinesForLocale(
    { actorName: input.actor, payload: input.payload },
    input.locale ?? 'en'
  )
  if (!four) {
    return null
  }
  const clean = (value: string, limit: number): string =>
    sanitizeImInlineText(scrubDirectToolText(value, input.secrets), limit)
  const lines = [
    `**${four.whoLabel}**: ${clean(four.who, 64)}`,
    `**${four.matterLabel}**: ${clean(four.matter, 160)}`,
    `**${four.crossingLabel}**: ${clean(four.crossing, 240)}`,
    ...(four.hasEmployeeReason ? [`**${four.reasonLabel}**: ${clean(four.reason, 280)}`] : []),
    `**${four.scopeLabel}**: ${clean(four.scope, 240)}`
  ]
  if (input.isIrreversible && !input.resolvedBanner) {
    lines.push(input.copy.irreversibleWarning)
  }
  if (input.desktopOnly && !input.resolvedBanner) {
    lines.push('', input.copy.desktopRequired)
  }
  if (input.awaitingRetryNote && !input.resolvedBanner) {
    lines.push('', input.copy.awaitingNoteBody(input.isHumanApproval))
  }
  if (input.resolvedBanner) {
    lines.push('', `**${input.copy.status}**: ${input.resolvedBanner}`)
  }
  const titleKind = input.resolvedBanner
    ? 'resolved'
    : input.desktopOnly
      ? 'desktop'
      : input.isIrreversible
        ? 'irreversible'
        : 'normal'
  return {
    title: input.copy.govTitle(input.proposalId.slice(0, 8), titleKind),
    markdown: lines.join('\n'),
    template: input.resolvedBanner ? 'grey' : input.isIrreversible ? 'red' : 'orange',
    footerNote:
      input.resolvedBanner ??
      (input.desktopOnly
        ? input.copy.desktopRequiredFooter
        : input.awaitingRetryNote
          ? input.copy.awaitingNoteFooter
          : input.copy.defaultGovFooter),
    actions: input.resolvedBanner || input.desktopOnly ? [] : (input.actions ?? [])
  }
}
