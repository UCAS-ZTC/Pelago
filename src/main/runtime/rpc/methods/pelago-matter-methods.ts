// The page of one matter in the owner's window, and more instructions for it. Employees get neither.
import {
  PelagoMatterDetailsParams,
  PelagoMatterInstructParams
} from '../../../../shared/ztc-bots/pelago-matter-contract'
import { readMatterDetails } from '../../../bots/pelago-matter/matter-details'
import { addMatterInstructions } from '../../../bots/pelago-matter/matter-instruct'
import { typedByOf } from '../callers/rpc-caller-typed-by'
import { defineMethod } from '../core'
import { assertBotManagementOwner, assertHumanOwner } from './bots-caller-gates'

export const PELAGO_MATTER_METHODS = [
  defineMethod({
    name: 'bots.matter.details',
    permission: 'workspace',
    params: PelagoMatterDetailsParams,
    handler: async ({ ref }, context) => {
      assertBotManagementOwner(context, 'Only the owner can open the details of a matter.')
      return { matter: await readMatterDetails(context.runtime, ref) }
    }
  }),

  defineMethod({
    name: 'bots.matter.instruct',
    permission: 'workspace',
    params: PelagoMatterInstructParams,
    handler: async ({ ref, text }, context) => {
      assertHumanOwner(context, 'bots.matter.instruct')
      assertBotManagementOwner(context, 'Only the owner can add instructions to a matter.')
      return addMatterInstructions(context.runtime, ref, text, typedByOf(context))
    }
  })
] as const
