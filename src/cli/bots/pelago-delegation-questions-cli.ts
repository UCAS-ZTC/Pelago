// CLI handlers for `pelago bot delegation ask`, `answer`, and `progress`.
import type { PelagoDelegationRecord } from '../../shared/ztc-bots/pelago-delegation-contract'
import { getBooleanFlag, getOptionalStringFlag, getRepeatedStringFlag } from '../arguments/flags'
import { getTextOrFileFlag } from '../arguments/text-or-file-flag'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'

export const PELAGO_DELEGATION_QUESTION_HANDLERS: Record<string, CommandHandler> = {
  'bot delegation ask': async ({ flags, client, json }) => {
    const question = getTextOrFileFlag(flags, 'question')
    if (!question) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Missing --question <sentence> or --question-file <path>'
      )
    }
    const rawId = getOptionalStringFlag(flags, 'id')?.trim()
    const explicitDelegation = getOptionalStringFlag(flags, 'delegation')?.trim()
    const explicitQuestionId = getOptionalStringFlag(flags, 'question-id')?.trim()
    const questionId =
      explicitQuestionId ?? (rawId && rawId.startsWith('Q-') ? rawId : undefined)
    const delegationId =
      explicitDelegation ?? (rawId && !rawId.startsWith('Q-') ? rawId : undefined)
    const options = getRepeatedStringFlag(flags, 'option')
      .map((entry) => entry.trim())
      .filter(Boolean)

    const res = await callBots<{
      ok: boolean
      message: string
      question?: { questionId: string }
    }>(client, 'bots.delegation.ask', {
      ...(delegationId ? { delegationId } : {}),
      ...(questionId ? { questionId } : {}),
      question,
      ...(options.length > 0 ? { options } : {}),
      ...pelagoCliBotCaller()
    })
    printResult(res, json, (out) =>
      out.question?.questionId ? `${out.message} (${out.question.questionId})` : out.message
    )
  },

  'bot delegation answer': async ({ flags, client, json }) => {
    const questionId =
      getOptionalStringFlag(flags, 'id')?.trim() ??
      getOptionalStringFlag(flags, 'question-id')?.trim()
    if (!questionId) {
      throw new RuntimeClientError('invalid_argument', 'Missing question ID (<Q-xxx> or --id <Q-xxx>)')
    }
    const text = getTextOrFileFlag(flags, 'text')
    if (!text) {
      throw new RuntimeClientError('invalid_argument', 'Missing --text <answer> or --text-file <path>')
    }
    const res = await callBots<{ ok: boolean; message: string }>(
      client,
      'bots.delegation.answer',
      { questionId, text, ...pelagoCliBotCaller() }
    )
    printResult(res, json, (out) => out.message)
  },

  'bot delegation progress': async ({ flags, client, json }) => {
    const note = getTextOrFileFlag(flags, 'note')
    if (!note) {
      throw new RuntimeClientError('invalid_argument', 'Missing --note <sentence> or --note-file <path>')
    }
    const agreement = getTextOrFileFlag(flags, 'agreement')
    const delegationId =
      getOptionalStringFlag(flags, 'delegation')?.trim() ??
      getOptionalStringFlag(flags, 'id')?.trim()
    const res = await callBots<{
      ok: boolean
      delegation?: PelagoDelegationRecord
      message?: string
    }>(
      client,
      'bots.delegation.progress',
      {
        ...(delegationId ? { delegationId } : {}),
        note,
        ...(getBooleanFlag(flags, 'tells-everyone') ? { tellsEveryone: true } : {}),
        ...(agreement ? { agreement } : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(res, json, ({ delegation, message }) =>
      delegation
        ? `Updated progress for ${delegation.delegationId}: ${delegation.progressNote}`
        : (message ?? 'Done.')
    )
  }
}
