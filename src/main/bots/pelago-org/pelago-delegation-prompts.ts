// Prompt builders for Pelago hierarchical directives, auto-harvested reports, batches, and escalations.
import type { Bot } from '../../../shared/bot-types'
import { PELAGO_OWNER_ORIGIN_LABEL } from '../../../shared/orchestration/workers/dispatched-worker-attention'
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import type {
  PelagoDelegationRecord,
  PelagoDelegationSharedFile
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { BOT_ORCA_CLI } from '../bot-preamble'
import {
  buildPelagoBatchCompletePrompt,
  formatDelegationDeliverableRefLines
} from './pelago-delegation-batch-complete-prompt'
import { reviewWaysWords } from './pelago-delegation-review-words'
import { acceptVersionWords, correctedReportNoteLine } from './pelago-delegation-correction-prompts'
import { orderContextLines, type OrderContext } from './pelago-delegation-order'
import { filesUnderAllNames } from './pelago-order-original'
import { formatSharedReferenceFilesPromptLines } from './pelago-delegation-shared-files-cleanup'
import type { CurrentFileHashResult } from './pelago-deliverable-file-facts'
import { rewriteTextFromStagedSharedFiles } from './pelago-handed-file-refs'

export { buildPelagoBatchCompletePrompt }

/** Who asked for a turn, in its header: attention alerts the owner only for what no bot asked for. */
export function delegationOriginTag(origin: Bot | null): string {
  const label = origin
    ? `${inlineUntrusted(origin.name)} (${inlineUntrusted(normalizeBotOrg(origin).title ?? normalizeBotOrg(origin).role)})`
    : PELAGO_OWNER_ORIGIN_LABEL
  return `From: ${label}`
}

/** A result goes back to the employee before anybody else sees it. */
export function resultCheckHeader(
  record: Pick<PelagoDelegationRecord, 'delegationId'>,
  issuer: Bot | null
): string {
  return `[Pelago Result Check \u00b7 Delegation ${record.delegationId} \u00b7 ${delegationOriginTag(issuer)}]`
}

/** The issuer's word on the work, for the helpers of the one who takes it on. */
function subAgentHintLines(record: PelagoDelegationRecord): string[] {
  const { requestedTier, requestedSpecialty } = record.routing ?? {}
  if (!requestedTier && !requestedSpecialty) {
    return []
  }
  const flags = [
    ...(requestedTier ? [`--tier ${requestedTier}`] : []),
    ...(requestedSpecialty ? [`--specialty ${requestedSpecialty}`] : [])
  ].join(' ')
  return [
    `Suggested Sub-agents: ${flags} (you do this task on your own model; for parts you hand out: \`${BOT_ORCA_CLI} bot model run ${flags} --prompt "..."\`)`
  ]
}

/** What an employee reads when a task that failed or stalled comes to it once more. */
export function buildPelagoRetryNote(what: string): string {
  return [
    '[Pelago: second and last try of this task]',
    what,
    `Find out what went wrong before you repeat it. A part that needs a stronger model can go to a sub-agent: \`${BOT_ORCA_CLI} bot model run --tier frontier --prompt "..."\`. Then report as usual.`
  ].join('\n')
}

/** A manager is there to be asked. The owner may be away for hours: with three files finished, a whole order stood still
 *  over the price of a chair. */
function whenSomethingIsMissing(asksOwner: boolean, how: string): string {
  return asksOwner
    ? `Decide creative/content choices yourself and note them on delivery. When concrete facts (numbers, names, prices) are missing and the work is of use without them, never make them up: mark their place as open, hand the work in and name them in the report. Ask the owner first ${how} only when the answer decides how the work is done; finish unaffected parts, then pause \u2014 the task stays in progress while you wait.`
    : `Decide creative/content choices yourself and note them on delivery; only ask ${how} when concrete facts (numbers, names, prices) are missing or unclear, finish unaffected parts, then pause \u2014 the task stays in progress while you wait.`
}

export function buildPelagoDirectivePrompt(
  record: PelagoDelegationRecord,
  issuer: Bot | null,
  options?: {
    useNativeCollabTools?: boolean
    fallbackCliReport?: boolean
    issuerHome?: string | null
    display?: { title?: string; body?: string; acceptanceCriteria?: string | null }
    /** What a manager put right in files this task is about. */
    putRight?: readonly string[]
    /** The orders above this one and the colleagues beside it. */
    order?: { context: OrderContext; nameOf: (botId: string) => string }
  }
): string {
  const activeFiles = record.sharedFilesCleanedAt ? undefined : record.sharedFiles
  const title =
    options?.display?.title ??
    rewriteTextFromStagedSharedFiles(record.title, activeFiles, options?.issuerHome)
  const body =
    options?.display?.body ??
    rewriteTextFromStagedSharedFiles(record.body, activeFiles, options?.issuerHome)
  const criteria =
    options?.display && 'acceptanceCriteria' in options.display
      ? options.display.acceptanceCriteria
      : record.acceptanceCriteria === null
        ? null
        : rewriteTextFromStagedSharedFiles(record.acceptanceCriteria, activeFiles, options?.issuerHome)
  const reportLines = options?.useNativeCollabTools
    ? [
        `When done, save deliverable files in your Shared Deliverable Workspace and call \`delegation_report\` (in the same language as the task) with \`delegation_id: "${record.delegationId}"\`, a concise \`summary\`, and optional \`deliverable_paths\` / \`checks\` / \`artifact_ids\`.`,
        whenSomethingIsMissing(issuer === null, 'via `delegation_ask` (`question`, optional `options`)'),
        `Pelago itself shows what you are doing and whom you wait for. When others on this order must now do something differently because of what you find or hear, call \`delegation_progress\` with \`note\` and \`tells_everyone: true\`: it reaches all of them at once.`,
        `Reserve \`delegation_escalate\` (\`delegation_id: "${record.delegationId}"\`, \`reason\`, \`severity: "blocker"\`) for when the task truly cannot continue.`,
        ...(options?.fallbackCliReport
          ? [
              `If those tools are missing from your tool list, report with \`${BOT_ORCA_CLI} bot report --delegation ${record.delegationId} --summary "<deliverable>"\`.`
            ]
          : [])
      ]
    : [
        `When done, save deliverable files in your Shared Deliverable Workspace and report (in the same language as the task) in ONE standalone command (no \`&&\` or \`;\`; no double quotes inside single quotes): \`${BOT_ORCA_CLI} bot report --delegation ${record.delegationId} (--summary "<deliverable>" | --summary-file <path>) [--deliverables "<abs-path1,abs-path2>"] [--checks "a; b" | --checks-file <path>] [--artifacts "<art_id1,art_id2>"]\``,
        whenSomethingIsMissing(
          issuer === null,
          `(\`${BOT_ORCA_CLI} bot delegation ask --question "<one sentence>" [--option "<choice>"]...\`)`
        ),
        `Pelago itself shows what you are doing and whom you wait for. When others on this order must now do something differently because of what you find or hear: \`${BOT_ORCA_CLI} bot delegation progress --note "<what changed>" --tells-everyone\` reaches all of them at once.`,
        `Reserve \`${BOT_ORCA_CLI} bot escalate --delegation ${record.delegationId} --reason "<blocker>"\` for when the task truly cannot continue.`
      ]
  const sharedFileLines = formatSharedReferenceFilesPromptLines(activeFiles, issuer)
  return [
    `[Pelago Directive · Delegation ${record.delegationId} · ${delegationOriginTag(issuer)}]`,
    `Title: ${inlineUntrusted(title)}`,
    ...(criteria
      ? [`Acceptance Criteria: ${inlineUntrusted(criteria)}`]
      : []),
    ...(record.grantScopes.length > 0
      ? [`Temporary Config Grants (scoped to this delegation): ${record.grantScopes.join(', ')}`]
      : []),
    ...subAgentHintLines(record),
    '',
    fenceQuotedText(body),
    ...(options?.order
      ? orderContextLines(
          options.order.context,
          options.order.nameOf,
          PELAGO_OWNER_ORIGIN_LABEL,
          (text) =>
            rewriteTextFromStagedSharedFiles(
              text,
              filesUnderAllNames(activeFiles, options.order?.context.above ?? []),
              options.issuerHome
            )
        )
      : []),
    ...(sharedFileLines.length > 0 ? ['', ...sharedFileLines] : []),
    ...(options?.putRight?.length ? ['', ...options.putRight] : []),
    '',
    ...reportLines,
    'If you find a mistake after you handed in, report again with all files before it is accepted: the new report replaces the earlier one.',
    'Note: If your turn ends without an explicit report and no child tasks or workers are active, Pelago auto-captures your final reply for your superior.'
  ].join('\n')
}

export type PelagoSuperiorWakeKind =
  | 'reported'
  | 'corrected_report'
  | 'auto_captured'
  | 'failed'
  | 'stalled'
  | 'escalated'
  | 'late_recovery'
  | 'review_reminder'
  | 'review_escalated'

export function buildPelagoSuperiorWakePrompt(
  delegation: PelagoDelegationRecord,
  assigneeName: string,
  kind: PelagoSuperiorWakeKind,
  detail: string,
  options?: {
    useNativeCollabTools?: boolean
    hasSuperior?: boolean
    liveHashes?: ReadonlyMap<string, CurrentFileHashResult>
    /** The owner's words the result is judged by (`askedForLines`). */
    askedFor?: readonly string[]
  }
): string {
  const who = inlineUntrusted(assigneeName)
  const internalTag = options?.hasSuperior ? ' \u00b7 Internal' : ''
  const header =
    kind === 'auto_captured'
      ? `[Pelago Auto-Captured Report${internalTag} · ${delegation.delegationId} · ${who} ended its turn without explicit report]`
      : kind === 'corrected_report'
        ? `[Pelago Corrected Report${internalTag} · ${delegation.delegationId} · ${who}]`
        : kind === 'late_recovery'
          ? `[Pelago Late Batch Recovery${internalTag} · ${delegation.batchId ? `Batch ${inlineUntrusted(delegation.batchId)} · ` : ''}${delegation.delegationId} · ${who} recovered with a deliverable]`
          : kind === 'review_reminder'
            ? `[Pelago Review Reminder${internalTag} · ${delegation.delegationId} · ${who}]`
            : kind === 'review_escalated'
              ? `[Pelago Review Escalation${internalTag} · ${delegation.delegationId} · ${who}]`
              : `[Pelago Delegation ${kind.toUpperCase()}${internalTag} · ${delegation.delegationId} · ${who}]`
  const deliverableLines = formatDelegationDeliverableRefLines(delegation, '', options?.liveHashes)
  const nextActionsLine =
    kind === 'failed'
      ? options?.useNativeCollabTools
        ? `Next actions: call native tool \`delegation_action\` with \`delegation_id: "${delegation.delegationId}"\` and \`action: "reject"\` (retry with \`feedback\`) or \`action: "cancel"\`, or dispatch to another employee via \`delegation_dispatch\`.`
        : `Next actions: \`${BOT_ORCA_CLI} bot delegation reject --id ${delegation.delegationId} --feedback "..."\` (retry), \`${BOT_ORCA_CLI} bot delegation cancel --id ${delegation.delegationId}\`, or \`${BOT_ORCA_CLI} bot dispatch\` to another employee.`
      : options?.useNativeCollabTools
        ? `Next actions: call native tool \`delegation_action\` with \`delegation_id: "${delegation.delegationId}"\` and \`action: "accept" | "reject" | "cancel"\` (optional \`note\` when accepting; \`feedback\` when rejecting).`
        : `Next actions: \`${BOT_ORCA_CLI} bot delegation accept --id ${delegation.delegationId} [--note "<what you checked>"]\`, \`${BOT_ORCA_CLI} bot delegation reject --id ${delegation.delegationId} --feedback "..."\`, or \`${BOT_ORCA_CLI} bot delegation cancel --id ${delegation.delegationId}\`.`
  return [
    header,
    `Task: ${inlineUntrusted(delegation.title)}`,
    ...(kind === 'corrected_report' ? [correctedReportNoteLine(delegation)] : []),
    '',
    fenceQuotedText(detail),
    ...(deliverableLines.length > 0 ? ['', ...deliverableLines] : []),
    ...(options?.askedFor ?? []),
    '',
    [
      nextActionsLine,
      acceptVersionWords(delegation, Boolean(options?.useNativeCollabTools)),
      // Only work that was handed in can be accepted, left or put right.
      delegation.status === 'submitted' ? reviewWaysWords(Boolean(options?.useNativeCollabTools)) : ''
    ]
      .filter(Boolean)
      .join(' ')
  ].join('\n')
}

export function buildPelagoEscalationPrompt(
  callerBotName: string,
  severity: 'warn' | 'blocker',
  reason: string,
  delegationId: string | null,
  options?: { hasSuperior?: boolean }
): string {
  const internalTag = options?.hasSuperior ? ' \u00b7 Internal' : ''
  return [
    `[Pelago Escalation (${severity})${internalTag} · From: ${inlineUntrusted(callerBotName)}${delegationId ? ` · Delegation ${delegationId}` : ''}]`,
    fenceQuotedText(reason),
    '',
    'Decide whether to resolve, reassign to another subordinate, or escalate further upward.'
  ].join('\n')
}

export function buildPelagoReworkPrompt(
  delegationId: string,
  revision: number,
  maxRevisions: number,
  feedback: string,
  origin: Bot | null,
  sharedFiles?: readonly PelagoDelegationSharedFile[],
  /** For a manager's words: how the employee can answer them. */
  more: readonly string[] = []
): string {
  const sharedLines = formatSharedReferenceFilesPromptLines(sharedFiles, origin)
  return [
    `[Pelago Rework Request (${revision}/${maxRevisions}) · Delegation ${delegationId} · ${delegationOriginTag(origin)}]`,
    fenceQuotedText(feedback),
    ...(more.length > 0 ? ['', ...more] : []),
    ...(sharedLines.length > 0 ? ['', ...sharedLines] : [])
  ].join('\n')
}
