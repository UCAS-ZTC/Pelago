// Collects all that belongs to one matter from the stores it lies in. Each source is read by itself: one that cannot be
// read is named, and the others are shown.
import { parseOrcaSessionAddress } from '../../../shared/agent-session/identity/orca-session-address'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type {
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { enrichDelegationsWithLiveProgress } from '../pelago-org/pelago-delegation-live-progress'
import { isSharedEmployeeChat } from '../pelago-org/pelago-matter-chat-stop'
import type { OrderNote } from '../pelago-org/pelago-order-note-queries'
import { expandSessionLineageIds, sessionAddresses } from '../pelago-org/pelago-session-open-work'
import { readChatsToResume } from '../pelago-org/pelago-tasks-to-resume'
import { OPEN_END, readOwnerWords, type OwnerWords } from './matter-chat-order'
import {
  automationRunEnd,
  automationRunStart,
  type MatterRoot,
  type MatterRootFound,
  type ReadSource
} from './matter-root'

/** A chat of the matter, and the time in which its work counts as part of it. */
export type MatterChat = { sessionId: string; from: number; until: number }

export type MatterWorkflow = { run: PelagoPipelineRun; steps: PelagoPipelineStepExecution[] }

export type MatterTask = { task: PelagoDelegationRecord; level: number; stepId: string | null }

export type MatterRecords = {
  root: MatterRoot
  /** As a tree, each part right below the one it was handed on from. */
  tasks: MatterTask[]
  workflows: MatterWorkflow[]
  chats: MatterChat[]
  sheets: PelagoGovernanceProposalRecord[]
  questions: PelagoDelegationQuestionRecord[]
  /** Colleagues who have not answered yet. */
  requests: { id: string; title: string; toBotId: string; since: number }[]
  /** What the owner added after the order was given. */
  added: OwnerWords[]
  /** What held at each time, as whoever is responsible wrote it down. */
  agreements: OrderNote[]
  /** The chat of an order, or of a run, works at this moment. */
  isChatWorking: boolean
  /** That chat was cut off by the end of the app and waits to be resumed. */
  isChatToResume: boolean
}

const MAX_RUNS = 20
const MAX_TASKS = 400

/** SQLite keeps `datetime('now')` as UTC without saying so. */
const sqliteTime = (text: string): number => Date.parse(`${text.replace(' ', 'T')}Z`) || 0

/** In the order of a tree. A task handed out after its chat's own task was settled hangs below that one. */
function asTree(
  tasks: readonly PelagoDelegationRecord[],
  steps: readonly PelagoPipelineStepExecution[]
): MatterTask[] {
  const byId = new Map(tasks.map((task) => [task.delegationId, task]))
  const ofChat = new Map(
    tasks.flatMap((task) => (task.assigneeSessionId ? [[task.assigneeSessionId, task.delegationId] as const] : []))
  )
  const parentOf = (task: PelagoDelegationRecord): string | null => {
    if (task.parentDelegationId && byId.has(task.parentDelegationId)) {
      return task.parentDelegationId
    }
    const issuer = task.issuerSessionId ? ofChat.get(task.issuerSessionId) : undefined
    return issuer && issuer !== task.delegationId && byId.get(issuer)!.createdAt <= task.createdAt ? issuer : null
  }
  const below = new Map<string | null, PelagoDelegationRecord[]>()
  for (const task of tasks.toSorted((a, b) => a.createdAt - b.createdAt)) {
    const parent = parentOf(task)
    below.set(parent, [...(below.get(parent) ?? []), task])
  }
  const stepOf = (task: PelagoDelegationRecord): string | null =>
    steps.find((step) => step.sessionId !== null && step.sessionId === task.issuerSessionId)?.stepExecId ?? null
  const tree: MatterTask[] = []
  const seen = new Set<string>()
  const walk = (parent: string | null, level: number): void => {
    for (const task of below.get(parent) ?? []) {
      if (!seen.has(task.delegationId)) {
        seen.add(task.delegationId)
        tree.push({ task, level, stepId: level === 0 ? stepOf(task) : null })
        walk(task.delegationId, level + 1)
      }
    }
  }
  walk(null, 0)
  return tree
}

async function tasksOf(
  runtime: OrcaRuntimeService,
  root: MatterRoot,
  own: readonly MatterChat[]
): Promise<PelagoDelegationRecord[]> {
  const { supervisor, taskReads } = runtime.pelagoOrg
  const withAllBelow = async (task: PelagoDelegationRecord): Promise<PelagoDelegationRecord[]> => [
    task,
    ...(await supervisor.tasksOfMatter({ root: task }))
  ]
  if (root.kind === 'task') {
    return withAllBelow(root.task)
  }
  const found: PelagoDelegationRecord[] = []
  for (const { sessionId, from, until } of own) {
    const given = await taskReads.tasksHandedOutFrom(expandSessionLineageIds(sessionId), from)
    for (const task of given.filter((entry) => entry.createdAt < until).slice(0, MAX_TASKS)) {
      found.push(...(await withAllBelow(task)))
    }
  }
  return found
}

/** Workflow runs that were started from these chats while they worked on the matter. */
async function workflowsOf(
  runtime: OrcaRuntimeService,
  root: MatterRoot,
  chats: readonly MatterChat[]
): Promise<MatterWorkflow[]> {
  const own = root.kind === 'workflow' ? [root.run] : []
  const from = Math.min(...chats.map((chat) => chat.from), ...own.map((run) => run.createdAt))
  const started = Number.isFinite(from)
    ? (await runtime.pelagoPipelines.listRunsKeyset({ sinceMs: from, limit: 500 })).filter(
        (run) =>
          run.runId !== own[0]?.runId &&
          ((own.length > 0 && run.parentRunId === own[0]!.runId) ||
            chats.some(
              ({ sessionId, from: since, until }) =>
                run.cursor.originSessionId !== undefined &&
                expandSessionLineageIds(sessionId).includes(run.cursor.originSessionId) &&
                run.createdAt >= since &&
                run.createdAt < until
            ))
      )
    : []
  return Promise.all(
    [...own, ...started.toSorted((a, b) => a.createdAt - b.createdAt)].slice(0, MAX_RUNS).map(async (run) => ({
      run,
      steps: await runtime.pelagoPipelines.listStepExecutions(run.runId)
    }))
  )
}

function requestsOf(runtime: OrcaRuntimeService, chats: readonly MatterChat[]): MatterRecords['requests'] {
  const db = runtime.getExistingOrchestrationDb?.()
  if (!db || chats.length === 0) {
    return []
  }
  const byId = chats.flatMap((chat) => expandSessionLineageIds(chat.sessionId).map((id) => ({ ...chat, sessionId: id })))
  const addresses = sessionAddresses([...new Set(byId.map((chat) => chat.sessionId))])
  return db.listOpenBotRequestsFrom(addresses).flatMap(({ request, message }) => {
    const since = sqliteTime(request.created_at)
    const from = parseOrcaSessionAddress(message.from_handle)
    // Kept to the second, so the one in which the order was written counts as well.
    return byId.some((chat) => chat.sessionId === from && since >= chat.from - 1_000 && since < chat.until)
      ? [{ id: message.id, title: message.subject || message.body, toBotId: request.to_bot_id, since }]
      : []
  })
}

function ownChats(root: MatterRoot): MatterChat[] {
  switch (root.kind) {
    case 'chat':
      return root.order.spans.map((span) => ({ sessionId: root.order.sessionId, ...span }))
    case 'schedule':
      return root.run.chatSessionId
        ? [
            {
              sessionId: root.run.chatSessionId,
              from: automationRunStart(root.run),
              until: automationRunEnd(root.run) ?? OPEN_END
            }
          ]
        : []
    case 'task':
    case 'workflow':
      return []
  }
}

async function addedTo(runtime: OrcaRuntimeService, root: MatterRoot): Promise<OwnerWords[]> {
  if (root.kind === 'chat') {
    return root.order.added
  }
  const chat = root.kind === 'task' ? root.task.assigneeSessionId : null
  return chat && !isSharedEmployeeChat(runtime, chat) ? readOwnerWords(chat) : []
}

export async function readMatterRecords(
  runtime: OrcaRuntimeService,
  { root, task: asked }: MatterRootFound,
  read: ReadSource,
  now: number
): Promise<MatterRecords> {
  const own = ownChats(root)
  const stepChats = (workflows: readonly MatterWorkflow[]): MatterChat[] =>
    workflows.flatMap(({ run, steps }) =>
      steps.flatMap((step) =>
        step.sessionId && !isSharedEmployeeChat(runtime, step.sessionId)
          ? [{ sessionId: step.sessionId, from: step.startedAt ?? run.createdAt, until: step.finishedAt ?? OPEN_END }]
          : []
      )
    )
  const first = root.kind === 'workflow' ? await read('workflows', () => workflowsOf(runtime, root, []), []) : []
  const found = await read(
    'tasks',
    () => tasksOf(runtime, root, [...own, ...stepChats(first)]),
    root.kind === 'task' ? [root.task] : []
  )
  if (asked && !found.some((task) => task.delegationId === asked.delegationId)) {
    found.push(asked, ...(await read('tasks', () => runtime.pelagoOrg.supervisor.tasksOfMatter({ root: asked }), [])))
  }
  const unique = [...new Map(found.map((task) => [task.delegationId, task])).values()].slice(0, MAX_TASKS)
  const taskChats = unique.flatMap((task): MatterChat[] => {
    const ids = new Set([task.assigneeSessionId, ...(task.revisionHistory ?? []).map((entry) => entry.sessionId)])
    return [...ids].flatMap((sessionId) =>
      sessionId
        ? [
            {
              sessionId,
              from: task.createdAt,
              until: isSharedEmployeeChat(runtime, sessionId) ? (task.settledAt ?? OPEN_END) : OPEN_END
            }
          ]
        : []
    )
  })
  const workflows = await read('workflows', () => workflowsOf(runtime, root, [...own, ...taskChats]), first)
  const chats = [...own, ...taskChats, ...stepChats(workflows)]
  const delegationIds = unique.map((task) => task.delegationId)
  const runIds = workflows.map(({ run }) => run.runId)
  const { taskReads } = runtime.pelagoOrg
  const ownNow = own.filter((chat) => root.kind === 'chat' && chat.until === OPEN_END).map((chat) => chat.sessionId)
  const [tasks, sheets, questions, requests, added, agreements, toResume] = await Promise.all([
    enrichDelegationsWithLiveProgress(runtime, unique, now).catch(() => unique),
    read(
      'sheets',
      () =>
        taskReads.sheetsOfMatter({
          delegationIds,
          runIds,
          chats: chats.flatMap((chat) => expandSessionLineageIds(chat.sessionId).map((sessionId) => ({ ...chat, sessionId })))
        }),
      []
    ),
    read('questions', () => taskReads.questionsOfMatter({ delegationIds, runIds }), []),
    read('colleagues', () => requestsOf(runtime, chats), []),
    read('chat', () => addedTo(runtime, root), []),
    read('tasks', () => taskReads.agreementsOfMatter(delegationIds), []),
    read('chat', () => readChatsToResume(ownNow), new Map<string, number>())
  ])
  return {
    root,
    tasks: asTree(tasks, workflows.flatMap(({ steps }) => steps)),
    workflows,
    chats,
    sheets,
    questions,
    requests,
    added,
    agreements,
    isChatWorking: own.some(
      (chat) => chat.until === OPEN_END && getStructuredAgentSessionHost()?.publishedWork(chat.sessionId)?.working === true
    ),
    isChatToResume: toResume.size > 0
  }
}
