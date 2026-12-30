// Additional Pelago Direct collaboration services: `approval_request`, `model_runs`, `model_stop`,
// and employee automation management (`automation_create`, `automation_edit`, `automation_trial_accept`).
import type { Bot } from '../../shared/bot-types'
import type { PelagoModelSubrunStatus } from '../../shared/ztc-bots/pelago-model-subrun-types'
import type {
  EmployeeAutomationCreateInput,
  EmployeeAutomationEditInput
} from '../automations/automation-employee-ops'
import {
  listSubrunsForCaller,
  stopSubrunForCaller
} from '../bots/pelago-model-routing/pelago-model-subrun-registry'
import { deliverOrWakeSettledSubrunBatch } from '../bots/pelago-model-routing/pelago-model-subrun-wake'
import {
  requestMatterApprovalForEmployee,
  type MatterRequestAsker
} from '../bots/pelago-org/pelago-matter-request-ask'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  acceptCollabAutomationTrial,
  createCollabAutomation,
  editCollabAutomation
} from './pelago-direct-collab-automation-ops'
import type { PelagoDirectCollabCaller } from './pelago-direct-collab-types'

export type PelagoDirectExtraCollabServices = {
  requestMatterApproval?: (
    caller: PelagoDirectCollabCaller,
    input: Pick<MatterRequestAsker, 'signal' | 'onNotice'> & {
      kind: string
      what: string
      why: string
    }
  ) => Promise<Record<string, unknown>>
  listModelSubruns?: (
    caller: PelagoDirectCollabCaller,
    input: { id?: string; status?: PelagoModelSubrunStatus; limit?: number }
  ) => Promise<Record<string, unknown>>
  stopModelSubrun?: (
    caller: PelagoDirectCollabCaller,
    input: { id: string }
  ) => Promise<Record<string, unknown>>
  createAutomation?: (
    caller: PelagoDirectCollabCaller,
    input: EmployeeAutomationCreateInput
  ) => Promise<Record<string, unknown>>
  editAutomation?: (
    caller: PelagoDirectCollabCaller,
    input: EmployeeAutomationEditInput
  ) => Promise<Record<string, unknown>>
  acceptAutomationTrial?: (
    caller: PelagoDirectCollabCaller,
    input: { id: string }
  ) => Promise<Record<string, unknown>>
}

type RequireOwnerBotFn = (
  runtime: OrcaRuntimeService,
  caller: PelagoDirectCollabCaller,
  options?: { allowPersonaDevTools?: boolean }
) => Promise<Bot>

export function createPelagoDirectExtraCollabServices(
  runtime: OrcaRuntimeService,
  requireVerifiedOwnerBot: RequireOwnerBotFn
): Required<PelagoDirectExtraCollabServices> {
  return {
    requestMatterApproval: async (caller, { kind, what, why, signal, onNotice }) => {
      const bot = await requireVerifiedOwnerBot(runtime, caller, { allowPersonaDevTools: true })
      const text = await requestMatterApprovalForEmployee(
        runtime,
        { bot, sessionId: caller.sessionId, actsForOwner: true, signal, onNotice },
        { kind, what, why }
      )
      return { text }
    },
    listModelSubruns: async (caller, input) => {
      const bot = await requireVerifiedOwnerBot(runtime, caller, { allowPersonaDevTools: true })
      const res = await listSubrunsForCaller({
        isOwner: false,
        botId: bot.id,
        ...(input.id ? { id: input.id } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(input.limit ? { limit: input.limit } : {})
      })
      if (input.id) {
        if (!res.run) {
          throw new Error(`No model subtask found with id "${input.id}" for ${bot.name}.`)
        }
        return { run: res.run }
      }
      return { count: res.runs.length, runs: res.runs }
    },
    stopModelSubrun: async (caller, input) => {
      const bot = await requireVerifiedOwnerBot(runtime, caller, { allowPersonaDevTools: true })
      const res = await stopSubrunForCaller(runtime, {
        isOwner: false,
        botId: bot.id,
        id: input.id
      })
      if (res.batchToCheck) {
        void deliverOrWakeSettledSubrunBatch(
          runtime,
          res.batchToCheck.callerSessionId,
          res.batchToCheck.batchKey
        ).catch(() => undefined)
      }
      return { ok: true, stopped: res.stopped, run: res.run }
    },
    createAutomation: async (caller, input) => {
      const bot = await requireVerifiedOwnerBot(runtime, caller)
      return createCollabAutomation(runtime, bot, caller.sessionId, input)
    },
    editAutomation: async (caller, input) => {
      const bot = await requireVerifiedOwnerBot(runtime, caller)
      return editCollabAutomation(runtime, bot, caller.sessionId, input)
    },
    acceptAutomationTrial: async (caller, input) => {
      const bot = await requireVerifiedOwnerBot(runtime, caller)
      return acceptCollabAutomationTrial(runtime, bot, caller.sessionId, input.id)
    }
  }
}
