// Finds the matter that a record belongs to: from a sheet, a question, a file or a task up to what the owner asked for.
// It follows only links that were written down. Where one is missing, the record stands for itself.
import type { Automation } from '../../../shared/automations/automation-definition'
import type { ReadonlyAutomationRun } from '../../../shared/automations/history/automation-run'
import { isFinalAutomationRunStatus } from '../../../shared/automations/history/automation-run'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoMatterRef, PelagoMatterSource } from '../../../shared/ztc-bots/pelago-matter-contract'
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { mainSessionOf } from '../pelago-model-routing/pelago-model-subrun-slots'
import { isSharedEmployeeChat } from '../pelago-org/pelago-matter-chat-stop'
import { expandSessionLineageIds } from '../pelago-org/pelago-session-lineage-ids'
import { readChatOrder, readChatOrderAt, type ChatOrder } from './matter-chat-order'

export type MatterRoot =
  | { kind: 'task'; task: PelagoDelegationRecord }
  | { kind: 'workflow'; run: PelagoPipelineRun }
  | { kind: 'schedule'; run: ReadonlyAutomationRun; automation: Automation | undefined }
  | { kind: 'chat'; order: ChatOrder }

export type MatterRootFound = {
  root: MatterRoot
  /** The task that was asked about, where the way up from it is not the way down from the root. */
  task?: PelagoDelegationRecord
}

/** Notes that a source could not be read, and goes on without it. */
export type ReadSource = <T>(source: PelagoMatterSource, read: () => Promise<T> | T, otherwise: T) => Promise<T>

const MAX_HOPS = 12

export const automationRunStart = (run: ReadonlyAutomationRun): number =>
  run.dispatchedAt ?? run.startedAt ?? run.createdAt

function field(payloadJson: string, key: string): string | null {
  try {
    const payload: unknown = JSON.parse(payloadJson)
    const value: unknown = typeof payload === 'object' && payload !== null ? Reflect.get(payload, key) : null
    return typeof value === 'string' && value ? value : null
  } catch {
    return null
  }
}

export class MatterRootFinder {
  private hops = 0

  constructor(
    private readonly runtime: OrcaRuntimeService,
    private readonly read: ReadSource
  ) {}

  private get tasks() {
    return this.runtime.pelagoOrg.taskReads
  }

  async find(ref: PelagoMatterRef): Promise<MatterRootFound | null> {
    switch (ref.kind) {
      case 'task':
        return this.ofTask(ref.id)
      case 'sheet':
        return this.ofSheet(ref.id)
      case 'question': {
        const question = await this.runtime.pelagoOrg.getDelegationQuestion(ref.id)
        return question?.delegationId
          ? this.ofTask(question.delegationId)
          : question?.pipelineRunId
            ? this.ofWorkflow(question.pipelineRunId)
            : null
      }
      case 'file':
        return this.ofFile(ref.id)
      case 'workflow':
        return this.ofWorkflow(ref.id)
      case 'schedule': {
        const run = this.runtime.listAutomationRuns().find((entry) => entry.id === ref.id)
        return run ? { root: this.scheduleRoot(run) } : null
      }
      case 'chat': {
        const order = ref.messageId ? await readChatOrder(ref.id, ref.messageId) : null
        return order ? { root: { kind: 'chat', order: this.endedByRun(order) } } : null
      }
    }
  }

  private async ofTask(delegationId: string): Promise<MatterRootFound | null> {
    const task = await this.tasks.topTask(delegationId)
    if (!task) {
      return null
    }
    const above =
      task.issuerBotId && task.issuerSessionId
        ? await this.ofChatAt(task.issuerSessionId, task.createdAt, task.delegationId)
        : null
    return above ? { ...above, task: above.task ?? task } : { root: { kind: 'task', task } }
  }

  private async ofWorkflow(runId: string): Promise<MatterRootFound | null> {
    let run = await this.runtime.pelagoPipelines.getRun(runId)
    for (let hop = 0; run?.parentRunId && hop < MAX_HOPS; hop += 1) {
      const parent = await this.runtime.pelagoPipelines.getRun(run.parentRunId)
      if (!parent) {
        break
      }
      run = parent
    }
    if (!run) {
      return null
    }
    const from = run.cursor.originSessionId
    return (from ? await this.ofChatAt(from, run.createdAt) : null) ?? { root: { kind: 'workflow', run } }
  }

  private async ofSheet(proposalId: string): Promise<MatterRootFound | null> {
    const sheet = await this.runtime.pelagoOrg.getProposal(proposalId)
    if (!sheet) {
      return null
    }
    if (sheet.delegationId) {
      const found = await this.ofTask(sheet.delegationId)
      if (found) {
        return found
      }
    }
    if (sheet.action === 'pipeline.gate_approval') {
      return this.ofWorkflow(sheet.targetId)
    }
    const chat = field(sheet.payloadJson, 'mainSessionId') ?? field(sheet.payloadJson, 'sessionId')
    return chat ? this.ofChatAt(chat, sheet.createdAt) : null
  }

  private async ofFile(artifactId: string): Promise<MatterRootFound | null> {
    const [file] = await this.runtime.pelagoArtifacts.getManySummaries([artifactId])
    if (!file) {
      return null
    }
    const byTask = file.taskId ? await this.ofTask(file.taskId) : null
    return byTask ?? (file.sessionId ? this.ofChatAt(file.sessionId, file.createdAt) : null)
  }

  /** What a chat was working on at that time. */
  private async ofChatAt(
    sessionId: string,
    at: number,
    except?: string
  ): Promise<MatterRootFound | null> {
    this.hops += 1
    if (this.hops > MAX_HOPS) {
      return null
    }
    const chat = mainSessionOf(sessionId)
    const ids = expandSessionLineageIds(chat)
    if (!isSharedEmployeeChat(this.runtime, chat)) {
      const task = await this.tasks.taskOfChatAt(ids, at)
      if (task && task.delegationId !== except) {
        return this.ofTask(task.delegationId)
      }
      const step = await this.read(
        'workflows',
        async () => {
          const found = await this.runtime.pelagoPipelines.findLatestStepBySession(chat)
          if (found.kind === 'unreadable') {
            throw new Error('The workflows could not be read.')
          }
          return found.kind === 'found' ? found.step : null
        },
        null
      )
      if (step) {
        return this.ofWorkflow(step.runId)
      }
    }
    const order = await this.read('chat', () => readChatOrderAt(chat, at), null)
    const run = await this.read('schedules', () => this.runOfChatAt(ids, at), null)
    const since = order?.spans.findLast((span) => span.from <= at)?.from ?? 0
    if (run && (!order || automationRunStart(run) >= since)) {
      return { root: this.scheduleRoot(run) }
    }
    return order ? { root: { kind: 'chat', order: this.endedByRun(order) } } : null
  }

  private runsOfChat(sessionIds: readonly string[]): ReadonlyAutomationRun[] {
    return this.runtime
      .listAutomationRuns()
      .filter((run) => run.chatSessionId !== null && sessionIds.includes(run.chatSessionId))
      .toSorted((a, b) => automationRunStart(a) - automationRunStart(b))
  }

  private runOfChatAt(sessionIds: readonly string[], at: number): ReadonlyAutomationRun | null {
    return this.runsOfChat(sessionIds).findLast((run) => automationRunStart(run) <= at) ?? null
  }

  /** A schedule that ran in the same chat afterwards has a matter of its own. */
  private endedByRun(order: ChatOrder): ChatOrder {
    const starts = this.runsOfChat(expandSessionLineageIds(order.sessionId)).map(automationRunStart)
    return {
      ...order,
      spans: order.spans.map(({ from, until }) => ({
        from,
        until: Math.min(until, ...starts.filter((start) => start > from))
      }))
    }
  }

  private scheduleRoot(run: ReadonlyAutomationRun): MatterRoot {
    return {
      kind: 'schedule',
      run,
      automation: this.runtime.listAutomations().find((entry) => entry.id === run.automationId)
    }
  }
}

/** Until when the chat worked on this run: the next run in it, or the end of this one. */
export function automationRunEnd(run: ReadonlyAutomationRun): number | null {
  if (!isFinalAutomationRunStatus(run.status)) {
    return null
  }
  return run.outputSnapshot?.capturedAt ?? run.usage?.collectedAt ?? run.precheckResult?.completedAt ?? automationRunStart(run)
}
