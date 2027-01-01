// CLI handler & concise formatter for `pelago bot delegation accept` (single and `--batch`).
import type {
  PelagoDelegationBatchAcceptResult,
  PelagoDelegationRecord
} from '../../shared/ztc-bots/pelago-delegation-contract'
import { getOptionalStringFlag } from '../arguments/flags'
import { getTextOrFileFlag } from '../arguments/text-or-file-flag'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'

export function formatDelegationBatchAcceptResult(batch: PelagoDelegationBatchAcceptResult): string {
  const acceptedIds = batch.accepted.map((item) => item.delegationId)
  const lines = [
    `Batch "${batch.batchId}": accepted ${batch.acceptedCount}, skipped ${batch.skippedCount}.`
  ]
  if (acceptedIds.length > 0) {
    lines.push(`Accepted: ${acceptedIds.join(', ')}`)
  }
  for (const item of batch.skipped) {
    lines.push(`Skipped ${item.delegationId} [${item.status}]: ${item.reason}`)
  }
  return lines.join('\n')
}

export const handleBotDelegationAccept: CommandHandler = async ({ flags, client, json }) => {
  const delegationId = getOptionalStringFlag(flags, 'id')?.trim()
  const batchId = getOptionalStringFlag(flags, 'batch')?.trim()
  if (Boolean(delegationId) === Boolean(batchId)) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Provide either --id <D-xxx> or --batch <batch-id>, not both.'
    )
  }
  const feedback = getTextOrFileFlag(flags, 'feedback')
  const note = getTextOrFileFlag(flags, 'note')
  const versionRaw = getOptionalStringFlag(flags, 'report-version')?.trim()
  if (versionRaw !== undefined && (batchId || !/^[1-9]\d{0,3}$/.test(versionRaw))) {
    throw new RuntimeClientError(
      'invalid_argument',
      '--report-version takes the version number that came with the report, and goes with --id.'
    )
  }
  if (batchId) {
    const res = await callBots<{ batch: PelagoDelegationBatchAcceptResult }>(
      client,
      'bots.delegation.action',
      {
        batchId,
        action: 'accept',
        ...(feedback ? { feedback } : {}),
        ...(note ? { note } : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(res, json, ({ batch }) => formatDelegationBatchAcceptResult(batch))
    return
  }
  const res = await callBots<{ delegation: PelagoDelegationRecord }>(
    client,
    'bots.delegation.action',
    {
      delegationId,
      action: 'accept',
      ...(versionRaw ? { reportVersion: Number.parseInt(versionRaw, 10) } : {}),
      ...(feedback ? { feedback } : {}),
      ...(note ? { note } : {}),
      ...pelagoCliBotCaller()
    }
  )
  printResult(res, json, ({ delegation }) => `Accepted delegation ${delegation.delegationId}.`)
}
