// Read-only questions of the owner's window about delegated tasks: what waits for the owner, how single tasks stand.
import {
  PelagoDelegationGetParams,
  PelagoDelegationStatesParams,
  PelagoOwnerWaitingParams
} from '../../../../shared/ztc-bots/pelago-owner-waiting-contract'
import { enrichDelegationsWithLiveProgress } from '../../../bots/pelago-org/pelago-delegation-live-progress'
import { readTaskTallies } from '../../../bots/pelago-org/pelago-task-tallies'
import { defineMethod } from '../core'
import { assertBotManagementOwner } from './bots-caller-gates'

const REFUSAL = 'Only the owner can read the tasks that wait for them.'

export const PELAGO_OWNER_WAITING_METHODS = [
  defineMethod({
    name: 'bots.org.ownerWaiting',
    permission: 'workspace',
    params: PelagoOwnerWaitingParams,
    handler: async (params, context) => {
      assertBotManagementOwner(context, REFUSAL)
      const waiting = await context.runtime.pelagoOrg.taskReads.ownerWaiting({
        ...params,
        now: Date.now()
      })
      const stuck = await enrichDelegationsWithLiveProgress(context.runtime, waiting.stuck).catch(
        () => waiting.stuck
      )
      return { ...waiting, stuck }
    }
  }),

  defineMethod({
    name: 'bots.delegation.states',
    permission: 'workspace',
    params: PelagoDelegationStatesParams,
    handler: async (params, context) => {
      assertBotManagementOwner(context, REFUSAL)
      return { states: await context.runtime.pelagoOrg.taskReads.states(params.ids) }
    }
  }),

  defineMethod({
    name: 'bots.delegation.tallies',
    permission: 'workspace',
    params: null,
    handler: async (_params, context) => {
      assertBotManagementOwner(context, REFUSAL)
      return { tallies: await readTaskTallies(context.runtime) }
    }
  }),

  defineMethod({
    name: 'bots.delegation.get',
    permission: 'workspace',
    params: PelagoDelegationGetParams,
    handler: async (params, context) => {
      assertBotManagementOwner(context, REFUSAL)
      return { delegation: await context.runtime.pelagoOrg.taskReads.get(params.delegationId) }
    }
  })
] as const
