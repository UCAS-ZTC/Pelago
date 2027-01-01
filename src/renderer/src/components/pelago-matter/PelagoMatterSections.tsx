// The parts of a matter's page that only show: others who are waited for, who does what, progress and files.
import { useId, useState } from 'react'
import { ChevronRight, FileCheck2 } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { reportCorrectionTime } from '../../../../shared/ztc-bots/pelago-delegation-correction'
import type {
  PelagoMatterDetails,
  PelagoMatterFile,
  PelagoMatterPart
} from '../../../../shared/ztc-bots/pelago-matter-contract'
import { isDelegationInProgress } from '../../../../shared/ztc-bots/pelago-delegation-in-progress'
import type { ZtcEvidenceRef } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { PelagoDeliverableFileChip } from '../pelago-org/PelagoDeliverableFileChip'
import { PelagoClaimsMarkNote } from '../pelago-org/PelagoClaimsMarkNote'
import { labelDelegationStatus } from '../pelago-org/PelagoDelegationRow'
import { formatLocalizedDelegationNote } from '../pelago-org/pelago-delegation-localized-messages'
import {
  formatDelegationNowDoing,
  formatDelegationWaitingLabel
} from '../pelago-org/pelago-delegation-progress-format'
import { DOT, eventWords, waitWords, type MatterEventTone } from './pelago-matter-words'

const SHOWN_EVENTS = 7
const SHOWN_PARTS = 6
const SHOWN_FILES = 6
/** Deeper parts keep the place of the last one, so their names stay readable in a narrow window. */
const MAX_INDENT = 4

export function MatterSection({
  title,
  children
}: {
  title: string
  children: React.ReactNode
}): React.JSX.Element {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <h3 id={id} className="text-[13px] font-semibold text-foreground">
        {title}
      </h3>
      {children}
    </section>
  )
}

export function ShowAllButton({
  isOpen,
  count,
  onToggle
}: {
  isOpen: boolean
  count: number
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      aria-expanded={isOpen}
      onClick={onToggle}
      className="w-fit cursor-pointer rounded-sm text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
    >
      {isOpen
        ? t('pelago.matter.less', 'Show less')
        : t('pelago.matter.showAll', 'Show all ({{count}})', { count })}
    </button>
  )
}

export function PelagoMatterWaits({ waits }: { waits: PelagoMatterDetails['waits'] }): React.JSX.Element | null {
  const t = useTranslate()
  const [isOpen, setIsOpen] = useState(false)
  if (waits.length === 0) {
    return null
  }
  const shown = isOpen ? waits : waits.slice(0, 3)
  return (
    <MatterSection title={t('pelago.matter.waits', 'Waiting for others')}>
      <ul data-pelago-matter-waits={waits.length} className="flex min-w-0 flex-col gap-1">
        {shown.map((wait, index) => (
          <li key={`${index}:${wait.kind}`} className="truncate text-xs text-muted-foreground" title={wait.title}>
            <span className="text-foreground">{waitWords(wait, t)}</span>
            {wait.title ? `${DOT}${wait.title}` : ''}
          </li>
        ))}
      </ul>
      {waits.length > 3 ? (
        <ShowAllButton isOpen={isOpen} count={waits.length} onToggle={() => setIsOpen(!isOpen)} />
      ) : null}
    </MatterSection>
  )
}

/** What a part does at the moment, or what went wrong with it. */
export function partNowWords(part: PelagoMatterPart, t: ReturnType<typeof useTranslate>): string {
  if (isDelegationInProgress(part)) {
    return formatDelegationNowDoing({ status: part.status, progressNote: null, liveProgress: part.progress }, t)
  }
  return part.status === 'failed' && part.error ? formatLocalizedDelegationNote(t, part.error) : ''
}

function partTone(status: PelagoMatterPart['status']): string {
  switch (status) {
    case 'accepted':
      return 'text-status-success'
    case 'failed':
    case 'escalated':
    case 'stalled':
      return 'text-destructive'
    case 'submitted':
      return 'text-status-warning-text'
    default:
      return 'text-muted-foreground'
  }
}

export function PelagoMatterParts({
  parts,
  onOpenPart
}: {
  parts: readonly PelagoMatterPart[]
  onOpenPart: (part: PelagoMatterPart) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [isOpen, setIsOpen] = useState(false)
  // One task is no division of work; its state already stands at the top.
  if (parts.length < 2) {
    return null
  }
  const shown = isOpen ? parts : parts.slice(0, SHOWN_PARTS)
  return (
    <MatterSection title={t('pelago.matter.parts', 'Assignments ({{count}})', { count: parts.length })}>
      <ul data-pelago-matter-parts={parts.length} className="flex min-w-0 flex-col">
        {shown.map((part) => {
          // What it waits for says more than that it is in progress.
          const waiting = isDelegationInProgress(part) ? formatDelegationWaitingLabel(part.progress, t) : null
          const now = waiting ? '' : partNowWords(part, t)
          const state =
            waiting ??
            (part.kind === 'step' && part.status === 'accepted'
              ? t('pelago.matter.state.done', 'Done')
              : labelDelegationStatus(part.status, t))
          const isOwners = part.progress?.waitingOnKind !== 'subordinate' && !part.progress?.waitingOnName
          return (
            <li
              key={part.id}
              data-pelago-matter-part={part.id}
              data-level={part.level}
              style={{ paddingInlineStart: `${Math.min(part.level, MAX_INDENT) * 0.875}rem` }}
            >
              <button
                type="button"
                onClick={() => onOpenPart(part)}
                title={part.title}
                className="group flex w-full min-w-0 cursor-pointer items-baseline gap-2 rounded-sm py-1 text-left text-[13px] focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span className="min-w-0 flex-1 truncate">
                  {part.who ? <span className="font-medium text-foreground">{part.who}</span> : null}
                  <span className="text-muted-foreground group-hover:text-foreground">
                    {part.who ? DOT : ''}
                    {part.title}
                  </span>
                  {now ? <span className="text-xs text-muted-foreground">{`${DOT}${now}`}</span> : null}
                </span>
                <span
                  title={state}
                  className={cn(
                    'max-w-[45%] shrink-0 truncate text-xs',
                    waiting && isOwners ? 'text-status-warning-text' : partTone(part.status)
                  )}
                >
                  {state}
                </span>
                <ChevronRight className="size-3 shrink-0 self-center text-muted-foreground" aria-hidden />
              </button>
              <PelagoClaimsMarkNote
                mark={part.status === 'submitted' || part.status === 'accepted' ? part.claimsMark : null}
              />
            </li>
          )
        })}
      </ul>
      {parts.length > SHOWN_PARTS ? (
        <ShowAllButton isOpen={isOpen} count={parts.length} onToggle={() => setIsOpen(!isOpen)} />
      ) : null}
    </MatterSection>
  )
}

const DOT_COLOR: Record<MatterEventTone | 'now', string> = {
  ok: 'bg-status-success',
  open: 'bg-status-warning',
  bad: 'bg-destructive',
  plain: 'bg-muted-foreground/50',
  now: 'bg-primary'
}

export function PelagoMatterProgress({
  matter,
  now
}: {
  matter: Pick<PelagoMatterDetails, 'events' | 'parts' | 'state'>
  now: number
}): React.JSX.Element {
  const t = useTranslate()
  const [isOpen, setIsOpen] = useState(false)
  const { events, parts } = matter
  // With several parts each says itself what it does.
  const [only] = parts.length === 1 ? parts : []
  // What is waited for already stands there as an open request or question.
  const isTold =
    Boolean(only?.progress?.waitingOnKind) &&
    events.some((event) => event.outcome === 'open' && (event.kind === 'sheet' || event.kind === 'question'))
  const doing = only && !isTold && isDelegationInProgress(only) ? partNowWords(only, t) : ''
  const shown = isOpen ? events : events.slice(-(SHOWN_EVENTS - (doing ? 1 : 0)))
  const rows = [
    ...shown.map((event) => ({
      key: event.id,
      ...eventWords(event, t),
      time: reportCorrectionTime(event.at, now)
    })),
    ...(doing ? [{ key: 'now', line: doing, note: only?.who ?? '', tone: 'now' as const, time: '' }] : [])
  ]
  return (
    <MatterSection title={t('pelago.matter.progress', 'Progress')}>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {t('pelago.matter.noProgress', 'No progress recorded yet.')}
        </p>
      ) : (
        <ol data-pelago-matter-progress={rows.length} className="flex min-w-0 flex-col">
          {rows.map((row, index) => (
            <li key={row.key} data-tone={row.tone} className="relative flex min-w-0 gap-3 pb-3 last:pb-0">
              {index < rows.length - 1 ? (
                <span className="absolute top-3 bottom-0 left-[3.5px] w-px bg-border" aria-hidden />
              ) : null}
              <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', DOT_COLOR[row.tone])} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 text-[13px] leading-snug break-words text-foreground" title={row.line}>
                  {row.line}
                </p>
                <p className="line-clamp-2 text-xs break-words text-muted-foreground" title={row.note}>
                  {[row.time, row.note].filter(Boolean).join(DOT)}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
      {events.length > SHOWN_EVENTS ? (
        <ShowAllButton isOpen={isOpen} count={events.length} onToggle={() => setIsOpen(!isOpen)} />
      ) : null}
    </MatterSection>
  )
}

export function PelagoMatterFiles({
  files,
  canOpenLocalFile,
  onInspect
}: {
  files: readonly PelagoMatterFile[]
  canOpenLocalFile: boolean
  onInspect: (evidence: ZtcEvidenceRef, title: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const [isOpen, setIsOpen] = useState(false)
  if (files.length === 0) {
    return null
  }
  const shown = isOpen ? files : files.slice(0, SHOWN_FILES)
  return (
    <MatterSection title={t('pelago.matter.files', 'Files ({{count}})', { count: files.length })}>
      <div data-pelago-matter-files={files.length} className="flex min-w-0 flex-wrap items-center gap-1.5">
        {shown.map((file) =>
          file.path ? (
            <PelagoDeliverableFileChip
              key={file.path}
              filePath={file.path}
              canOpenLocalFile={canOpenLocalFile}
              variant="row"
            />
          ) : file.artifactId ? (
            <button
              key={file.artifactId}
              type="button"
              title={t('pelago.org.delegation.openEvidence', 'See what this result is based on')}
              onClick={() => onInspect({ artifactId: file.artifactId!, verdict: file.verdict }, file.name)}
              className="inline-flex h-5.5 max-w-full min-w-0 cursor-pointer items-center gap-1 rounded-md border border-border/80 bg-background/80 px-2 text-2xs text-foreground/90 transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <FileCheck2 className="size-3 shrink-0 text-muted-foreground" aria-hidden />
              <span className="max-w-48 truncate">{file.name}</span>
            </button>
          ) : null
        )}
      </div>
      {files.length > SHOWN_FILES ? (
        <ShowAllButton isOpen={isOpen} count={files.length} onToggle={() => setIsOpen(!isOpen)} />
      ) : null}
    </MatterSection>
  )
}
