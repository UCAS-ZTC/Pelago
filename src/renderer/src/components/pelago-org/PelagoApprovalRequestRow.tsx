// One pending approval: a plain sentence, the facts to judge it by, and the decision buttons.
import { useState } from 'react'
import { AlertTriangle, Check, ChevronDown, ChevronUp, Loader2, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useActionSettleGuard } from '@/hooks/use-action-settle-guard'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { parsePelagoApprovalPayload } from '../../../../shared/ztc-bots/pelago-approval-request-kind'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { memoryNotesOfProposal } from '../../../../shared/ztc-bots/pelago-memory-notes'
import { readWebFormEntries } from '../../../../shared/ztc-bots/pelago-web-form-entries'
import {
  PelagoStandingOfferButton,
  PelagoStandingOfferConfirmBox,
  usePelagoStandingOfferConfirm
} from './PelagoStandingOfferConfirm'
import {
  PelagoApprovalCollapsedDetails,
  PelagoApprovalFourLines
} from './PelagoApprovalFourLines'
import { PelagoCompanyToolSheet } from './PelagoCompanyToolSheet'
import { PelagoMemoryNotesChoice } from './PelagoMemoryNotesChoice'
import {
  extractStagedWritePreview,
  PelagoStagedWriteDiffPreview
} from './PelagoStagedWriteDiffPreview'
import { approvalFourLines } from './pelago-approval-boundary-ui'
import { approvalModelChange, describeApproval } from './pelago-approval-copy'
import { companyToolAsk } from './pelago-company-tool-ask'
import {
  extractExecutionProposalPreview,
  formatGovernanceDateTime,
  formatGovernanceRecordDisplay,
  formatPrettyJson,
  isGovernanceProposalIrreversible
} from './pelago-governance-format'
import type { PelagoApprovalScope } from './pelago-org-client'
import { useMarkApprovalSeen } from './use-mark-approval-seen'

const PRE_CLASS =
  'scrollbar-sleek overflow-x-auto overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-background/80 font-mono text-foreground'

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 gap-2 text-xs">
      <dt className="w-14 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 break-words text-foreground">{children}</dd>
    </div>
  )
}

function a2aFullRequest(item: PelagoGovernanceProposalRecord): string | null {
  const full = parsePelagoApprovalPayload(item.payloadJson)?.diffPreview
  return item.action === 'exec.a2a_invoke' && typeof full === 'string' && full.trim() ? full : null
}

export function PelagoApprovalRequestRow({
  item,
  taskTitle,
  canApproveMatter,
  busyDecision,
  note,
  onNoteChange,
  onDecide
}: {
  item: PelagoGovernanceProposalRecord
  taskTitle: string | null
  /** The host accepts an answer for the whole matter from its own desktop only. */
  canApproveMatter: boolean
  busyDecision: 'approved' | 'rejected' | null
  note: string
  onNoteChange: (note: string) => void
  /** `keep` lists the notes to save when some were taken out of a memory sheet. */
  onDecide: (
    decision: 'approved' | 'rejected',
    scope?: PelagoApprovalScope,
    keep?: number[]
  ) => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const [expanded, setExpanded] = useState(false)
  const [leftOut, setLeftOut] = useState<ReadonlySet<number>>(() => new Set())
  const standingConfirm = usePelagoStandingOfferConfirm(item.proposalId)
  const rootRef = useMarkApprovalSeen(item.proposalId)
  const busy = busyDecision !== null
  const settleGuard = useActionSettleGuard({ resetKey: item.proposalId, enabled: !busy })
  const bindCardRef = (node: HTMLDivElement | null): void => {
    rootRef.current = node
    settleGuard.containerRef(node)
  }
  const tool = companyToolAsk(item, t)
  if (tool) {
    return (
      <PelagoCompanyToolSheet
        item={item}
        ask={tool}
        rootRef={bindCardRef}
        busyDecision={busyDecision}
        settleGuard={settleGuard}
        onDecide={onDecide}
      />
    )
  }
  const irreversible = isGovernanceProposalIrreversible(item)
  const display = formatGovernanceRecordDisplay(item, t)
  const about = describeApproval(item, irreversible, t)
  const modelChange = approvalModelChange(item, t)
  const matterEffect = canApproveMatter ? about.matterEffect : null
  const standingChoice = canApproveMatter ? about.standingChoice : null
  const sensitiveRead = about.kind === 'sensitive_read'
  const warn = irreversible || about.kind === 'build_script'
  const hasStagedDiff = extractStagedWritePreview(item).length > 0
  const notes = memoryNotesOfProposal(item)
  const keep = notes.flatMap((_note, index) => (leftOut.has(index) ? [] : [index]))
  const preview = notes.length > 0 ? null : extractExecutionProposalPreview(item)
  const fourLines = notes.length === 0 && !about.gate ? approvalFourLines(item, taskTitle, t) : null
  const isExec = item.action.startsWith('exec.')
  // Exec requests store a fixed impact text as their reason; the approve line already says it.
  const statedReason = isExec || notes.length > 0 ? null : item.reason?.trim() || null
  const subject =
    about.filePath === null && notes.length === 0 && !about.gate
      ? isExec
        ? display.detailHint
        : display.summary
      : null
  // A long command is its own subject, cut short; the full text stands right below.
  const repeatsPreview = Boolean(
    subject && preview?.startsWith(subject.replace(/(?:\u2026|\.{3})$/, ''))
  )
  const fullRequest = expanded ? a2aFullRequest(item) : null
  const noteLabel = t('ztc.org.proposals.notePlaceholder', 'Optional decision note…')

  return (
    <div
      ref={bindCardRef}
      data-pelago-proposal-id={item.proposalId}
      data-pelago-approval-kind={about.kind}
      className="flex shrink-0 min-w-0 flex-col gap-2 overflow-hidden rounded-lg border border-border bg-muted/20 p-2.5"
    >
      <div className="min-w-0">
        <div className="min-w-0 break-words text-sm font-semibold text-foreground">
          {about.headline}
        </div>
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
          <span className="tabular-nums">{formatGovernanceDateTime(item.createdAt, locale)}</span>
          {sensitiveRead ? (
            <Badge variant="warning">
              {t('ztc.org.proposals.protectedFileShort', 'Protected file')}
            </Badge>
          ) : irreversible ? (
            <Badge variant="warning" data-pelago-irreversible-badge="">
              {t('ztc.org.proposals.irreversibleShort', 'Cannot be undone automatically')}
            </Badge>
          ) : null}
        </div>
      </div>

      {fourLines ? (
        <PelagoApprovalFourLines
          lines={fourLines}
          filledIn={readWebFormEntries(parsePelagoApprovalPayload(item.payloadJson)?.argsPreview)}
          managerNote={item.status === 'pending' ? item.decisionNote : null}
        />
      ) : (
        <>
          <dl className="flex min-w-0 flex-col gap-1">
            {about.gate ? (
              <Fact label={t('ztc.org.approvalField.why', 'Why')}>
                <span className="whitespace-pre-wrap">{about.gate.reason}</span>
              </Fact>
            ) : null}
            {about.purpose ? (
              <Fact label={t('ztc.org.approvalField.purpose', 'Purpose')}>
                <span className="break-words text-foreground">{about.purpose}</span>
              </Fact>
            ) : null}
            {about.filePath ? (
              <Fact label={t('ztc.org.approvalField.file', 'File')}>
                <span className="break-all font-mono text-2xs">{about.filePath}</span>
              </Fact>
            ) : null}
            {subject && !repeatsPreview ? (
              <Fact label={t('ztc.org.approvalField.subject', 'Request')}>
                <span>{subject}</span>
              </Fact>
            ) : null}
            {modelChange ? (
              <Fact label={t('ztc.org.approvalField.model', 'Model')}>{modelChange}</Fact>
            ) : null}
            {about.cwd ? (
              <Fact label={t('ztc.org.approvalField.cwd', 'Folder')}>
                <span className="break-all font-mono text-2xs">{about.cwd}</span>
              </Fact>
            ) : null}
            {taskTitle ? (
              <Fact label={t('ztc.org.approvalField.task', 'For task')}>{taskTitle}</Fact>
            ) : null}
            {statedReason ? (
              <Fact label={t('ztc.org.approvalField.reason', 'Reason')}>{statedReason}</Fact>
            ) : null}
            {item.status === 'pending' && item.decisionNote ? (
              <Fact label={t('ztc.org.approvalField.manager', 'Manager')}>{item.decisionNote}</Fact>
            ) : null}
          </dl>

          {notes.length > 0 ? (
            <PelagoMemoryNotesChoice
              notes={notes}
              leftOut={leftOut}
              disabled={busy}
              onChange={setLeftOut}
            />
          ) : null}

          {preview && preview !== about.filePath ? (
            <pre className={`${PRE_CLASS} max-h-32 px-2 py-1 text-2xs`}>{preview}</pre>
          ) : null}
        </>
      )}
      {hasStagedDiff ? <PelagoStagedWriteDiffPreview proposal={item} /> : null}

      <dl className="flex min-w-0 flex-col gap-1">
        <Fact label={about.gate?.approve ?? t('ztc.org.approvalField.ifApproved', 'If approved')}>
          <span
            className={
              warn ? 'inline-flex items-start gap-1 text-[var(--status-warning-text)]' : undefined
            }
          >
            {warn ? <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden /> : null}
            <span className="min-w-0 break-words">{about.approveEffect}</span>
          </span>
        </Fact>
        {about.rejectEffect ? (
          <Fact label={about.gate?.reject ?? t('ztc.org.approvalField.ifRejected', 'If rejected')}>
            {about.rejectEffect}
          </Fact>
        ) : null}
        {matterEffect ? (
          <Fact label={t('ztc.org.approvalField.matter', 'Whole matter')}>{matterEffect}</Fact>
        ) : fourLines ? (
          <Fact label={t('ztc.org.approvalSheet.scope', 'Approval covers')}>
            {t('ztc.org.approvalSheet.onceOnly', 'This time only.')}
          </Fact>
        ) : null}
      </dl>

      <div className="flex flex-wrap items-center gap-1">
        <Button
          type="button"
          size="xs"
          disabled={busy || (notes.length > 0 && keep.length === 0)}
          aria-disabled={settleGuard.guarded || undefined}
          data-action-guarded={settleGuard.guarded ? 'true' : undefined}
          data-action-blocked={settleGuard.blockedFeedback ? 'true' : undefined}
          onKeyDown={settleGuard.guardKeyDown}
          onClick={settleGuard.guardClick(() => {
            if (keep.length < notes.length) {
              onDecide('approved', undefined, keep)
            } else if (matterEffect) {
              onDecide('approved', 'matter')
            } else {
              onDecide('approved')
            }
          })}
        >
          {busyDecision === 'approved' ? (
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <Check className="size-3" aria-hidden />
          )}
          <span>
            {about.gate
              ? about.gate.approve
              : matterEffect
                ? t('ztc.org.matter.approve', 'Approve this matter')
                : notes.length > 1
                  ? t('ztc.org.memoryNotes.save', 'Save {{count}} selected', { count: keep.length })
                  : hasStagedDiff
                    ? t('ztc.org.proposals.approveAndActivate', 'Approve & Activate')
                    : t('ztc.org.proposals.approve', 'Approve')}
          </span>
        </Button>
        {matterEffect ? (
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={busy}
            aria-disabled={settleGuard.guarded || undefined}
            data-action-guarded={settleGuard.guarded ? 'true' : undefined}
            data-action-blocked={settleGuard.blockedFeedback ? 'true' : undefined}
            onKeyDown={settleGuard.guardKeyDown}
            onClick={settleGuard.guardClick(() => onDecide('approved'))}
          >
            {t('ztc.org.matter.approveOnce', 'Just this once')}
          </Button>
        ) : null}
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={busy}
          aria-disabled={settleGuard.guarded || undefined}
          data-action-guarded={settleGuard.guarded ? 'true' : undefined}
          data-action-blocked={settleGuard.blockedFeedback ? 'true' : undefined}
          onKeyDown={settleGuard.guardKeyDown}
          onClick={settleGuard.guardClick(() => onDecide('rejected'))}
        >
          {busyDecision === 'rejected' ? (
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <X className="size-3" aria-hidden />
          )}
          <span>{about.gate?.reject ?? t('ztc.org.proposals.reject', 'Reject')}</span>
        </Button>
        {standingChoice ? (
          <PelagoStandingOfferButton
            open={standingConfirm.open}
            busy={busy}
            controlsId={standingConfirm.confirmId}
            buttonRef={standingConfirm.triggerRef}
            onToggle={standingConfirm.toggle}
          />
        ) : null}
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-expanded={expanded}
          onClick={() => setExpanded((open) => !open)}
        >
          {expanded ? (
            <ChevronUp className="size-3" aria-hidden />
          ) : (
            <ChevronDown className="size-3" aria-hidden />
          )}
          <span>
            {expanded
              ? t('ztc.org.proposals.hideDetails', 'Hide')
              : t('ztc.org.proposals.inspect', 'Inspect')}
          </span>
        </Button>
      </div>

      {standingChoice && standingConfirm.open ? (
        <PelagoStandingOfferConfirmBox
          id={standingConfirm.confirmId}
          message={standingChoice.confirmMessage}
          busy={busy}
          onConfirm={() => onDecide('approved', standingChoice.scope)}
          onCancel={standingConfirm.cancel}
        />
      ) : null}

      {expanded ? (
        <div className="flex min-w-0 flex-col gap-2 border-t border-border/60 pt-2">
          {fourLines ? (
            <PelagoApprovalCollapsedDetails
              preview={preview}
              cwd={about.cwd}
              filePath={about.filePath}
            />
          ) : null}
          <Input
            density="compact"
            value={note}
            onChange={(event) => onNoteChange(event.target.value)}
            aria-label={noteLabel}
            placeholder={noteLabel}
          />
          {fullRequest ? (
            <pre className={`${PRE_CLASS} max-h-60 border border-border/60 p-2 text-2xs`}>
              {fullRequest}
            </pre>
          ) : null}
          <details className="min-w-0 text-2xs text-muted-foreground">
            <summary className="cursor-pointer">
              {t('ztc.org.proposals.rawRecord', 'Raw record (for troubleshooting)')}
            </summary>
            <div className="mt-1 flex min-w-0 flex-col gap-1">
              <span className="break-all font-mono">
                {[item.proposalId, item.action, item.targetId, item.delegationId]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <pre className={`${PRE_CLASS} max-h-48 p-2 text-2xs`}>
                {formatPrettyJson(item.payloadJson)}
              </pre>
            </div>
          </details>
        </div>
      ) : null}
    </div>
  )
}
