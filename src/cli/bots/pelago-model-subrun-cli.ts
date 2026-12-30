// CLI handlers for `pelago bot model runs [--id]` and `pelago bot model stop --id`.
import type { PelagoModelSubrunRecord } from '../../shared/ztc-bots/pelago-model-subrun-types'
import { PELAGO_MODEL_SUBRUN_STATUSES } from '../../shared/ztc-bots/pelago-model-subrun-types'
import { getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'

function formatSubrunLine(rec: PelagoModelSubrunRecord): string {
  const scope = rec.providerId ? `${rec.agent}@${rec.providerId}` : rec.agent
  const target = `${scope}${rec.model ? `/${rec.model}` : ''} [${rec.tier}]`
  const elapsedSec = Math.max(0, Math.round(((rec.settledAt ?? Date.now()) - rec.startedAt) / 1000))
  return `  ${rec.runId}  ${rec.status.padEnd(9)}  ${target}  (${elapsedSec}s)  ${rec.promptPreview}`
}

export function formatModelSubrunDetail(rec: PelagoModelSubrunRecord): string {
  const scope = rec.providerId ? `${rec.agent}@${rec.providerId}` : rec.agent
  const target = `${scope}${rec.model ? `/${rec.model}` : ''} [${rec.tier}]`
  const lines = [
    `Subtask ${rec.runId} (session=${rec.childSessionId})`,
    `Status: ${rec.status} · Model: ${target} · Async: ${rec.asyncMode ? 'yes' : 'no'} · Delivery: ${rec.deliveryState}`,
    `Prompt: ${rec.promptPreview}`
  ]
  if (rec.modifiedFiles.length > 0) {
    lines.push(`Modified files: ${rec.modifiedFiles.join(', ')}`)
  }
  if (rec.errorMessage) {
    lines.push(`Error: ${rec.errorMessage}`)
  }
  if (rec.summary) {
    lines.push('', rec.summary)
  }
  return lines.join('\n')
}

export const PELAGO_MODEL_SUBRUN_CLI_HANDLERS: Record<string, CommandHandler> = {
  'bot model runs': async ({ flags, client, json }) => {
    const id = getOptionalStringFlag(flags, 'id')?.trim()
    const botId = getOptionalStringFlag(flags, 'bot')?.trim()
    const statusRaw = getOptionalStringFlag(flags, 'status')?.trim()
    if (statusRaw && !(PELAGO_MODEL_SUBRUN_STATUSES as readonly string[]).includes(statusRaw)) {
      throw new RuntimeClientError(
        'invalid_argument',
        `Invalid --status "${statusRaw}". Allowed: ${PELAGO_MODEL_SUBRUN_STATUSES.join(', ')}`
      )
    }
    const limitRaw = getOptionalStringFlag(flags, 'limit')?.trim()
    const limit = limitRaw ? Number(limitRaw) : undefined
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 50)) {
      throw new RuntimeClientError('invalid_argument', '--limit must be an integer between 1 and 50.')
    }
    const res = await callBots<{ runs: PelagoModelSubrunRecord[]; run: PelagoModelSubrunRecord | null }>(
      client,
      'pelago.models.botRuns',
      {
        ...(id ? { id } : {}),
        ...(botId ? { botId } : {}),
        ...(statusRaw ? { status: statusRaw } : {}),
        ...(limit !== undefined ? { limit } : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(res, json, (out) => {
      if (out.run) {
        return formatModelSubrunDetail(out.run)
      }
      if (out.runs.length === 0) {
        return 'No model subtasks found.'
      }
      return ['Model subtasks:', ...out.runs.map(formatSubrunLine)].join('\n')
    })
  },

  'bot model stop': async ({ flags, client, json }) => {
    const id = getOptionalStringFlag(flags, 'id')?.trim()
    if (!id) {
      throw new RuntimeClientError('invalid_argument', 'Required: --id <subtask-id>')
    }
    const botId = getOptionalStringFlag(flags, 'bot')?.trim()
    const res = await callBots<{ ok: true; stopped: boolean; run: PelagoModelSubrunRecord }>(
      client,
      'pelago.models.botStop',
      {
        id,
        ...(botId ? { botId } : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(res, json, (out) =>
      out.stopped
        ? `Stopped model subtask ${out.run.runId}.`
        : `Model subtask ${out.run.runId} was already ${out.run.status}.`
    )
  }
}
