// Which resting chats exist only for a job that is over and have nothing open, so their program and its command servers
// can stop without waiting for the owner's idle time. The next message starts them again with everything they had.
import type { Automation } from '../../shared/automations/automation-definition'
import {
  isFinalAutomationRunStatus,
  type AutomationRun
} from '../../shared/automations/history/automation-run'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import type { Bot } from '../../shared/bot-types'
import { wasOnlyUsedByRuns } from '../automations/emergency-stop/automation-run-chat-turns'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { peekControlledBrowserTarget } from '../pelago-direct/pelago-direct-browser-port'
import { createChatOrcaSessionIdResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { automationRuns, runtimeBotActivityHost } from './bot-activity-host'
import {
  readRuntimeBotFinishedTaskInputs,
  type BotFinishedTaskInputs
} from './bot-finished-task-state'
import { getSubrunRecord } from './pelago-model-routing/pelago-model-subrun-registry'
import type { BotDelegationSessionRow } from './pelago-org/pelago-delegation-chat-states'
import { hasPendingExecutionApprovalForDelegation } from './pelago-org/pelago-exec-approval-registry'
import {
  sessionAddresses,
  sessionWaitsForColleague,
  sessionWaitsForOwnWork
} from './pelago-org/pelago-session-open-work'

type Chat = { sessionId: string; root: string; ids: string[]; createdAt: number }

type BotJobs = {
  inputs: BotFinishedTaskInputs
  runs: readonly { run: AutomationRun; ownChat: boolean }[]
  wokenRoots: ReadonlySet<string>
}

/** Handed in counts: what the superior says to it comes as a message. An escalated task waits for an answer. */
const taskIsOver = ({ status, settledAt }: BotDelegationSessionRow): boolean =>
  status === 'submitted' ||
  status === 'accepted' ||
  status === 'canceled' ||
  status === 'failed' ||
  (status === 'rejected' && settledAt !== null)

const runHasOwnChat = (run: AutomationRun, automation: Automation | undefined): boolean =>
  run.trial === true || (automation !== undefined && automation.bot?.runsIn !== 'chat')

async function readBotJobs(
  runtime: OrcaRuntimeService,
  bot: Bot,
  rootOf: (sessionId: string) => string
): Promise<BotJobs | null> {
  const [inputs, woken] = await Promise.all([
    readRuntimeBotFinishedTaskInputs(runtime, bot.id),
    runtime.ztcEvents.listWakeBotNewChatDispatches(bot.id)
  ])
  if (!inputs) {
    return null
  }
  const host = runtimeBotActivityHost(runtime)
  const automations = host
    .automations()
    .filter((automation) => botOfHomeWorkspace([bot], automation.workspaceId))
  const byId = new Map(automations.map((automation) => [automation.id, automation]))
  return {
    inputs,
    runs: automationRuns(host, automations).map((run) => ({
      run,
      ownChat: runHasOwnChat(run, byId.get(run.automationId))
    })),
    wokenRoots: new Set(woken.map((entry) => rootOf(entry.sessionId)))
  }
}

/** Every job the chat was made for: true when over. None for a chat made for something else. */
async function jobsOf(
  runtime: OrcaRuntimeService,
  chat: Chat,
  tasks: readonly BotDelegationSessionRow[],
  jobs: BotJobs,
  rootOf: (sessionId: string) => string
): Promise<boolean[]> {
  const found = tasks.map(taskIsOver)
  for (const { run, ownChat } of jobs.runs) {
    if (run.chatSessionId && rootOf(run.chatSessionId) === chat.root) {
      const over = isFinalAutomationRunStatus(run.status)
      found.push(...(ownChat || !over ? [over] : []))
    }
  }
  if (jobs.wokenRoots.has(chat.root)) {
    found.push(true)
  }
  const requests = runtime
    .getExistingOrchestrationDb?.()
    ?.botRequestsToChat(sessionAddresses(chat.ids))
  // A request takes its place before the chat opened for it; one sent to an older chat is no reason to end that chat.
  if (requests && (!requests.over || Date.parse(`${requests.first}Z`) <= chat.createdAt)) {
    found.push(requests.over)
  }
  const [step, subrun] = await Promise.all([
    runtime.pelagoPipelines.findLatestStepBySession(chat.sessionId),
    getSubrunRecord(chat.sessionId)
  ])
  if (step.kind !== 'none') {
    found.push(
      step.kind === 'found' && ['completed', 'failed', 'canceled'].includes(step.step.status)
    )
  }
  if (subrun) {
    found.push(subrun.status !== 'running')
  }
  const host = getStructuredAgentSessionHost()
  // With a schedule its runs are deleted; the chat of one still says what it was opened for.
  if (found.length === 0 && host && (await wasOnlyUsedByRuns(host, chat.sessionId))) {
    found.push(true)
  }
  return found
}

function hasOpenWork(
  runtime: OrcaRuntimeService,
  chat: Chat,
  tasks: readonly BotDelegationSessionRow[],
  { delegationStates, needsYouChatIds, externalPendingSessionIds }: BotFinishedTaskInputs,
  rootOf: (sessionId: string) => string
): boolean {
  const waiting = [
    ...needsYouChatIds,
    ...externalPendingSessionIds,
    ...delegationStates.pendingSessionIds,
    ...(delegationStates.waitingSessionIds ?? [])
  ]
  return (
    waiting.some((id) => rootOf(id) === chat.root) ||
    tasks.some(
      ({ delegationId }) =>
        delegationStates.pendingDelegationIds.includes(delegationId) ||
        hasPendingExecutionApprovalForDelegation(delegationId)
    ) ||
    chat.ids.some(
      (id) =>
        sessionWaitsForOwnWork(runtime, id) ||
        sessionWaitsForColleague(runtime, id) ||
        // A page left as the employee filled it in closes with the program on Pelago Direct, and by itself after a while.
        peekControlledBrowserTarget(id).hasOpenPage
    )
  )
}

/** Of these chats, the ones whose job is over with nothing open. What can't be read leaves a chat as it is. */
export async function finishedJobChats(
  runtime: OrcaRuntimeService,
  sessionIds: readonly string[]
): Promise<ReadonlySet<string>> {
  const finished = new Set<string>()
  const store = readAgentSessionRecordStore()
  if (!store) {
    return finished
  }
  const rootOf = createChatOrcaSessionIdResolver(store)
  const bots = runtime.bots.list()
  const chatsOfBot = new Map<Bot, Chat[]>()
  for (const sessionId of sessionIds) {
    const record = store.getRecord(sessionId)
    const bot = record && botOfHomeWorkspace(bots, record.location.workspaceId)
    const root = rootOf(sessionId)
    if (
      !bot ||
      // Claude keeps the wake-ups it sets itself in its own process, where they can't be seen.
      record.provider === 'claude' ||
      isBotGroupMemberSession(root) ||
      (bot.chatSessionId && rootOf(bot.chatSessionId) === root)
    ) {
      continue
    }
    const ids = [...new Set([root, sessionId])]
    const createdAt = store.getRecord(root)?.createdAt ?? record.createdAt
    chatsOfBot.set(bot, [...(chatsOfBot.get(bot) ?? []), { sessionId, root, ids, createdAt }])
  }
  await Promise.all(
    [...chatsOfBot].map(async ([bot, chats]) => {
      try {
        const jobs = await readBotJobs(runtime, bot, rootOf)
        for (const chat of jobs ? chats : []) {
          const tasks = jobs!.inputs.delegationStates.delegations.filter(
            (row) => rootOf(row.assigneeSessionId) === chat.root
          )
          const found = await jobsOf(runtime, chat, tasks, jobs!, rootOf)
          if (
            found.length > 0 &&
            found.every(Boolean) &&
            !hasOpenWork(runtime, chat, tasks, jobs!.inputs, rootOf)
          ) {
            finished.add(chat.sessionId)
          }
        }
      } catch (error) {
        console.warn('[bots] could not tell which chats of an employee are finished', error)
      }
    })
  )
  return finished
}
