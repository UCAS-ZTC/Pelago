// What happened in a matter, oldest first: only what changes where it stands. Sheets and steps that only follow each
// other are told in one line.
import { correctedReports } from '../../../shared/ztc-bots/pelago-delegation-correction'
import type { PelagoDelegationRecord, PelagoDelegationRevisionEntry } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoMatterEvent } from '../../../shared/ztc-bots/pelago-matter-contract'
import { stoodBeforeOf } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { automationRunEnd } from './matter-root'
import type { MatterRecords, MatterWorkflow } from './matter-records'
import { filesOfResult, nameOfPath } from './matter-files'

type NameOf = (botId: string | null | undefined) => string | null

const MAX_NOTE = 300
const MAX_EVENTS = 300
/** What the words of a sheet are made from; staged file contents stay behind. */
const MAX_SHEET_PAYLOAD = 6_000

const noteOf = (text: string | null | undefined): { note?: string } => {
  const line = text?.replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE)
  return line ? { note: line } : {}
}

/** The first report of a round came before it was reworded, and accepting it wrote another time over its own. */
function handedInAt(task: PelagoDelegationRecord, entry: PelagoDelegationRevisionEntry): number {
  const first = task.revisionHistory?.find((one) => one.revision === entry.revision && one.isTooLate !== true && one.autoCaptured !== true) ?? entry
  const accepted = first.status === 'accepted' ? stoodBeforeOf({ resultJson: first.resultJson ?? null })?.at : undefined
  return accepted ?? first.settledAt ?? first.correctedAt!
}

function taskEvents(task: PelagoDelegationRecord, isTop: boolean, nameOf: NameOf): PelagoMatterEvent[] {
  const who = nameOf(task.assigneeBotId)
  const by = nameOf(task.issuerBotId)
  const title = isTop ? {} : { title: task.title }
  const id = task.delegationId
  const base = { who, ...title, outcome: null }
  const events: PelagoMatterEvent[] = []
  if (!isTop) {
    events.push({ id: `${id}:on`, at: task.createdAt, kind: 'handed_on', who: by, to: who, title: task.title, outcome: null })
  }
  for (const entry of task.revisionHistory ?? []) {
    if (entry.rejectedAt !== undefined) {
      events.push({
        ...base,
        id: `${id}:back:${entry.rejectedAt}`,
        at: entry.rejectedAt,
        kind: 'sent_back',
        ...noteOf(entry.feedback)
      })
    }
  }
  // Each report that another one took the place of: when the first of its round came, then what corrected it.
  const corrected = correctedReports(task).filter((entry) => entry.autoCaptured !== true)
  const corrections = corrected.map((entry): PelagoMatterEvent => ({
    ...base,
    id: `${id}:corrected:${entry.correctedAt}`,
    at: entry.correctedAt!,
    kind: 'corrected',
    ...noteOf(entry.changeNote)
  }))
  corrected.forEach((entry, index) => {
    if (corrected[index - 1]?.revision !== entry.revision) {
      events.push({ ...base, id: `${id}:in:${entry.revision}`, at: handedInAt(task, entry), kind: 'handed_in' })
    }
  })
  events.push(...corrections)
  const standsSince = corrected.at(-1)?.revision === task.revisionCount ? corrections.at(-1) : undefined
  const at = task.settledAt ?? task.updatedAt
  const before = stoodBeforeOf(task)
  const trouble = (kind: 'failed' | 'escalated' | 'stalled', since: number): PelagoMatterEvent => ({
    ...base,
    id: `${id}:${kind}`,
    at: since,
    kind,
    ...noteOf(task.lastError)
  })
  if (before && before.status !== 'submitted') {
    events.push(trouble(before.status, before.at))
  }
  switch (task.status) {
    case 'submitted':
    case 'accepted': {
      const files = filesOfResult(task.resultJson).paths.map(nameOfPath)
      const stands = { ...(files.length > 0 ? { files } : {}), outcome: task.status === 'accepted' ? ('yes' as const) : ('open' as const) }
      if (standsSince) {
        // The correction is the report that stands now.
        events[events.indexOf(standsSince)] = { ...standsSince, ...stands }
      } else {
        events.push({
          ...base,
          id: `${id}:in`,
          // Accepting it overwrote the time at which it came.
          at: before?.status === 'submitted' ? before.at : at,
          kind: 'handed_in',
          ...stands
        })
      }
      break
    }
    case 'failed':
    case 'escalated':
    case 'stalled':
      events.push(trouble(task.status, task.status === 'stalled' ? (task.stallNotifiedAt ?? at) : at))
      break
    case 'canceled':
      if (before?.status === 'submitted' && !standsSince) {
        events.push({ ...base, id: `${id}:in`, at: before.at, kind: 'handed_in' })
      }
      events.push({ ...base, id: `${id}:stopped`, at, kind: 'stopped', ...noteOf(task.feedback) })
      break
    case 'assigned':
    case 'in_progress':
    case 'rejected':
      break
  }
  return events
}

const outcomeOfSheet = (sheet: PelagoGovernanceProposalRecord): 'open' | 'yes' | 'no' =>
  sheet.status === 'pending' ? 'open' : sheet.status === 'approved' ? 'yes' : 'no'

const sheetEvent = (sheet: PelagoGovernanceProposalRecord): PelagoMatterEvent => ({
  id: sheet.proposalId,
  at: sheet.createdAt,
  kind: 'sheet',
  who: sheet.actorBotName,
  outcome: outcomeOfSheet(sheet),
  count: 1,
  refused: sheet.status === 'rejected' ? 1 : 0,
  sheet: {
    action: sheet.action,
    targetId: sheet.targetId,
    summary: sheet.summary.slice(0, MAX_NOTE),
    payloadJson: sheet.payloadJson.length > MAX_SHEET_PAYLOAD ? '{}' : sheet.payloadJson,
    actorBotName: sheet.actorBotName
  },
  ...noteOf(sheet.decisionNote)
})

function workflowEvents({ run, steps }: MatterWorkflow, isTop: boolean, nameOf: NameOf): PelagoMatterEvent[] {
  const end = run.settledAt
  const ofRun: PelagoMatterEvent[] = isTop
    ? []
    : [
        { id: `${run.runId}:start`, at: run.createdAt, kind: 'run', who: nameOf(run.initiatedByBotId), title: run.pipelineName, outcome: 'open' }
      ]
  const done = steps
    .filter((step) => step.nodeKind === 'agent_step' || step.status === 'failed')
    .filter((step) => step.status === 'completed' || step.status === 'failed')
    .map(
      (step): PelagoMatterEvent => ({
        id: step.stepExecId,
        at: step.finishedAt ?? step.updatedAt,
        kind: 'step',
        who: nameOf(step.botId),
        title: step.nodeTitle,
        outcome: step.status === 'completed' ? 'yes' : 'no',
        ...noteOf(step.status === 'failed' ? step.errorMessage : null)
      })
    )
  if (end !== null && run.status !== 'completed') {
    ofRun.push({
      id: `${run.runId}:end`,
      at: end,
      kind: run.status === 'canceled' ? 'stopped' : 'failed',
      who: null,
      title: run.pipelineName,
      outcome: null,
      ...noteOf(run.status === 'failed' ? run.errorMessage : null)
    })
  } else if (end !== null && !isTop) {
    ofRun.push({ id: `${run.runId}:end`, at: end, kind: 'run', who: null, title: run.pipelineName, outcome: 'yes' })
  }
  return [...ofRun, ...done]
}

/** What one employee does several times with nothing in between is one line: sheets with how many were refused, tasks
 *  handed on with all who got one. */
function joinAlike(events: readonly PelagoMatterEvent[]): PelagoMatterEvent[] {
  const joined: PelagoMatterEvent[] = []
  for (const event of events) {
    const last = joined.at(-1)
    const isAlike = last?.kind === event.kind && last.who === event.who
    const count = (last?.count ?? 1) + 1
    if (isAlike && event.kind === 'sheet' && (last.outcome === 'open') === (event.outcome === 'open')) {
      joined[joined.length - 1] = {
        ...last,
        at: event.at,
        count,
        refused: (last.refused ?? 0) + (event.refused ?? 0),
        note: undefined
      }
    } else if (isAlike && event.kind === 'handed_on') {
      const names = new Set([...(last.receivers ?? [last.to ?? '']), event.to ?? ''])
      joined[joined.length - 1] = { ...last, at: event.at, count, receivers: [...names].filter(Boolean) }
    } else {
      joined.push(event)
    }
  }
  return joined
}

export function eventsOf(
  records: MatterRecords,
  files: readonly { name: string; who: string | null; at: number }[],
  nameOf: NameOf
): PelagoMatterEvent[] {
  const { root, tasks, workflows, sheets, questions } = records
  const topId = root.kind === 'task' ? root.task.delegationId : null
  const events: PelagoMatterEvent[] = [
    ...records.added.map(
      (words): PelagoMatterEvent => ({ id: words.id, at: words.at, kind: 'instructed', who: null, outcome: null, ...noteOf(words.text) })
    ),
    ...records.agreements.map(
      (one): PelagoMatterEvent => ({
        id: one.noteId, at: one.createdAt, kind: 'agreed', who: nameOf(one.fromBotId), outcome: null, note: one.text
      })
    ),
    ...tasks.flatMap(({ task }) => taskEvents(task, task.delegationId === topId, nameOf)),
    ...sheets.map(sheetEvent),
    ...questions.map(
      (question): PelagoMatterEvent => ({
        id: question.questionId,
        at: question.createdAt,
        kind: 'question',
        who: nameOf(question.askerBotId),
        to: nameOf(question.answeredByBotId ?? question.currentTargetBotId),
        title: question.questionText.replace(/\s+/g, ' ').trim().slice(0, MAX_NOTE),
        outcome: question.status === 'open' ? 'open' : question.status === 'answered' ? 'yes' : 'no',
        ...noteOf(question.answerText)
      })
    ),
    ...workflows.flatMap((workflow) =>
      workflowEvents(workflow, root.kind === 'workflow' && root.run.runId === workflow.run.runId, nameOf)
    ),
    ...files.map(
      (file): PelagoMatterEvent => ({
        id: `file:${file.name}:${file.at}`,
        at: file.at,
        kind: 'file',
        who: file.who,
        files: [file.name],
        outcome: null
      })
    )
  ]
  if (root.kind === 'schedule') {
    const end = automationRunEnd(root.run)
    if (end !== null) {
      const isDone = root.run.status === 'completed'
      events.push({
        id: `${root.run.id}:end`,
        at: end,
        kind: isDone ? 'handed_in' : 'failed',
        who: nameOf(root.automation?.bot?.botId),
        outcome: null,
        ...noteOf(isDone ? root.run.outcomeSummary : root.run.error),
        ...((root.run.deliverables?.length ?? 0) > 0
          ? { files: root.run.deliverables!.map((file) => file.name) }
          : {})
      })
    }
  }
  return joinAlike(events.toSorted((a, b) => a.at - b.at)).slice(-MAX_EVENTS)
}
