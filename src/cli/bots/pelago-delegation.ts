// CLI commands for Pelago hierarchical delegations: dispatch, report, escalate, and delegation list/accept/reject/cancel.
import type { PelagoDelegationRecord } from '../../shared/ztc-bots/pelago-delegation-contract'
import {
  PELAGO_DELEGATION_GRANT_SCOPES,
  PELAGO_MAX_DELEGATION_TIMEOUT_MINUTES,
  PELAGO_MIN_DELEGATION_TIMEOUT_MINUTES,
  type PelagoDelegationGrantScope
} from '../../shared/ztc-bots/pelago-org-schema'
import { getBooleanFlag, getOptionalStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callBots, findBot } from './bot'
import { pelagoCliBotCaller } from './pelago-governance'

function parseGrantScopes(raw: string | undefined): PelagoDelegationGrantScope[] | undefined {
  if (!raw?.trim()) {
    return undefined
  }
  const scopes = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  const valid = new Set<string>(PELAGO_DELEGATION_GRANT_SCOPES)
  for (const scope of scopes) {
    if (!valid.has(scope)) {
      throw new RuntimeClientError(
        'invalid_argument',
        `Unknown grant scope "${scope}". Allowed: ${PELAGO_DELEGATION_GRANT_SCOPES.join(', ')}`
      )
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: validated against PELAGO_DELEGATION_GRANT_SCOPES above.
  return scopes as PelagoDelegationGrantScope[]
}

function parseJsonObject(
  raw: string | undefined,
  flag: string
): Record<string, unknown> | undefined {
  if (!raw?.trim()) {
    return undefined
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Invalid JSON for ${flag}: ${error instanceof Error ? error.message : String(error)}`
    )
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new RuntimeClientError('invalid_argument', `${flag} must be a JSON object.`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: validated plain JSON object above.
  return parsed as Record<string, unknown>
}

export const PELAGO_DELEGATION_HANDLERS: Record<string, CommandHandler> = {
  'bot dispatch': async ({ flags, client, json }) => {
    const toBot = getOptionalStringFlag(flags, 'to')?.trim()
    const title = getOptionalStringFlag(flags, 'title')?.trim()
    const body = getOptionalStringFlag(flags, 'body')?.trim()
    if (!toBot || !title || !body) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Required: --to <subordinate> --title <str> --body <str>'
      )
    }
    const criteria = getOptionalStringFlag(flags, 'criteria')?.trim()
    const batchId = getOptionalStringFlag(flags, 'batch')?.trim()
    const expectedCountRaw = getOptionalStringFlag(flags, 'expected-count')?.trim()
    let expectedCount: number | undefined
    if (expectedCountRaw !== undefined) {
      if (!/^\d+$/.test(expectedCountRaw)) {
        throw new RuntimeClientError(
          'invalid_argument',
          '--expected-count must be a positive integer between 1 and 200.'
        )
      }
      expectedCount = Number.parseInt(expectedCountRaw, 10)
      if (!Number.isSafeInteger(expectedCount) || expectedCount < 1 || expectedCount > 200) {
        throw new RuntimeClientError(
          'invalid_argument',
          '--expected-count must be a positive integer between 1 and 200.'
        )
      }
    }
    const parentDelegationId = getOptionalStringFlag(flags, 'parent')?.trim()
    const notifyPolicy = getOptionalStringFlag(flags, 'notify')?.trim()
    const grantScopes = parseGrantScopes(getOptionalStringFlag(flags, 'grant'))
    const tier = getOptionalStringFlag(flags, 'tier')?.trim()
    const specialty = getOptionalStringFlag(flags, 'specialty')?.trim()
    const timeoutShortRaw = getOptionalStringFlag(flags, 'timeout')?.trim()
    const timeoutLongRaw = getOptionalStringFlag(flags, 'timeout-minutes')?.trim()
    if (timeoutShortRaw !== undefined && timeoutLongRaw !== undefined) {
      throw new RuntimeClientError('invalid_argument', 'Pass either --timeout or --timeout-minutes, not both.')
    }
    const timeoutRaw = timeoutShortRaw ?? timeoutLongRaw
    let timeoutMinutes: number | undefined
    if (timeoutRaw !== undefined) {
      const rangeMsg = `--timeout must be an integer between ${PELAGO_MIN_DELEGATION_TIMEOUT_MINUTES} and ${PELAGO_MAX_DELEGATION_TIMEOUT_MINUTES} minutes.`
      if (!/^\d+$/.test(timeoutRaw)) { throw new RuntimeClientError('invalid_argument', rangeMsg) }
      timeoutMinutes = Number.parseInt(timeoutRaw, 10)
      if (!Number.isSafeInteger(timeoutMinutes) || timeoutMinutes < PELAGO_MIN_DELEGATION_TIMEOUT_MINUTES || timeoutMinutes > PELAGO_MAX_DELEGATION_TIMEOUT_MINUTES) {
        throw new RuntimeClientError('invalid_argument', rangeMsg)
      }
    }
    const maxRevRaw = getOptionalStringFlag(flags, 'max-revisions')?.trim()
    let maxRevisions: number | undefined
    if (maxRevRaw !== undefined) {
      if (!/^\d+$/.test(maxRevRaw)) {
        throw new RuntimeClientError(
          'invalid_argument',
          '--max-revisions must be an integer between 1 and 10.'
        )
      }
      maxRevisions = Number.parseInt(maxRevRaw, 10)
      if (!Number.isSafeInteger(maxRevisions) || maxRevisions < 1 || maxRevisions > 10) {
        throw new RuntimeClientError(
          'invalid_argument',
          '--max-revisions must be an integer between 1 and 10.'
        )
      }
    }

    const res = await callBots<{ delegation: PelagoDelegationRecord }>(
      client,
      'bots.delegation.dispatch',
      {
        toBot,
        title,
        body,
        ...(criteria ? { acceptanceCriteria: criteria } : {}),
        ...(batchId ? { batchId } : {}),
        ...(expectedCount !== undefined ? { expectedCount } : {}),
        ...(parentDelegationId ? { parentDelegationId } : {}),
        ...(notifyPolicy ? { notifyPolicy } : {}),
        ...(grantScopes ? { grantScopes } : {}),
        ...(tier ? { tier } : {}),
        ...(specialty ? { specialty } : {}),
        ...(timeoutMinutes !== undefined ? { timeoutMinutes } : {}),
        ...(maxRevisions !== undefined ? { maxRevisions } : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(
      res,
      json,
      ({ delegation }) =>
        `Dispatched ${delegation.delegationId} -> ${delegation.assigneeBotId} (${delegation.title}) [notify=${delegation.notifyPolicy}].`
    )
  },

  'bot report': async ({ flags, client, json }) => {
    const summary = getOptionalStringFlag(flags, 'summary')?.trim()
    if (!summary) {
      throw new RuntimeClientError('invalid_argument', 'Missing --summary <deliverable>')
    }
    const delegationId = getOptionalStringFlag(flags, 'delegation')?.trim()
    const result = parseJsonObject(getOptionalStringFlag(flags, 'result-json'), '--result-json')
    const artifactsRaw = getOptionalStringFlag(flags, 'artifacts')
    let artifactIds: string[] | undefined
    if (artifactsRaw !== undefined) {
      artifactIds = artifactsRaw
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean)
      if (artifactIds.length === 0) {
        throw new RuntimeClientError(
          'invalid_argument',
          '--artifacts must contain at least one comma-separated artifact ID.'
        )
      }
    }
    const rawDeliverablesFlag = getOptionalStringFlag(flags, 'deliverables')
    const rawDeliverableFlag = getOptionalStringFlag(flags, 'deliverable')
    let deliverablePaths: string[] | undefined
    if (rawDeliverablesFlag !== undefined || rawDeliverableFlag !== undefined) {
      const pluralEntries = rawDeliverablesFlag
        ? rawDeliverablesFlag.split(',').map((p) => p.trim()).filter(Boolean)
        : []
      // Keep singular `--deliverable` unsplit so file paths containing commas remain intact.
      const singleEntry = rawDeliverableFlag?.trim() ? [rawDeliverableFlag.trim()] : []
      deliverablePaths = [...new Set([...pluralEntries, ...singleEntry])]
      if (deliverablePaths.length === 0) {
        throw new RuntimeClientError(
          'invalid_argument',
          '--deliverables must contain at least one file path.'
        )
      }
    }
    const res = await callBots<{ delegation: PelagoDelegationRecord }>(
      client,
      'bots.delegation.report',
      {
        ...(delegationId ? { delegationId } : {}),
        summary,
        ...(result ? { result } : {}),
        ...(artifactIds?.length ? { artifactIds } : {}),
        ...(deliverablePaths?.length ? { deliverablePaths } : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(
      res,
      json,
      ({ delegation }) =>
        `Reported completion for ${delegation.delegationId}. Your superior has been notified.`
    )
  },

  'bot escalate': async ({ flags, client, json }) => {
    const reason = getOptionalStringFlag(flags, 'reason')?.trim()
    if (!reason) {
      throw new RuntimeClientError('invalid_argument', 'Missing --reason <blocker>')
    }
    const delegationId = getOptionalStringFlag(flags, 'delegation')?.trim()
    const severity = getOptionalStringFlag(flags, 'severity')?.trim()
    const res = await callBots<{
      targetBotName: string | null
      delegation: PelagoDelegationRecord | null
    }>(client, 'bots.delegation.escalate', {
      ...(delegationId ? { delegationId } : {}),
      reason,
      ...(severity ? { severity } : {}),
      ...pelagoCliBotCaller()
    })
    printResult(res, json, ({ targetBotName, delegation }) =>
      targetBotName
        ? `Escalated${delegation ? ` ${delegation.delegationId}` : ''} upward to ${targetBotName}.`
        : 'Escalated to your human owner (no active superior bot above you).'
    )
  },

  'bot delegation list': async ({ flags, client, json }) => {
    const botSelector = getOptionalStringFlag(flags, 'bot')?.trim()
    const botId = botSelector ? (await findBot(client, botSelector)).id : undefined
    const batchId = getOptionalStringFlag(flags, 'batch')?.trim()
    const activeOnly = getBooleanFlag(flags, 'active') || undefined
    const res = await callBots<{ delegations: PelagoDelegationRecord[] }>(
      client,
      'bots.delegation.list',
      {
        ...(botId ? { botId } : {}),
        ...(batchId ? { batchId } : {}),
        ...(activeOnly ? { activeOnly } : {}),
        ...pelagoCliBotCaller()
      }
    )
    printResult(res, json, ({ delegations }) =>
      delegations.length === 0
        ? 'No delegations recorded.'
        : delegations
            .map(
              (item) =>
                `${item.delegationId} [${item.status}${item.autoCaptured ? ':auto' : ''}] ${item.title}  assignee=${item.assigneeBotId}${item.batchId ? ` batch=${item.batchId}` : ''}`
            )
            .join('\n')
    )
  },

  'bot delegation accept': async ({ flags, client, json }) => {
    const delegationId = getOptionalStringFlag(flags, 'id')?.trim()
    if (!delegationId) {
      throw new RuntimeClientError('invalid_argument', 'Missing --id <D-xxx>')
    }
    const feedback = getOptionalStringFlag(flags, 'feedback')?.trim()
    const res = await callBots<{ delegation: PelagoDelegationRecord }>(
      client,
      'bots.delegation.action',
      { delegationId, action: 'accept', ...(feedback ? { feedback } : {}), ...pelagoCliBotCaller() }
    )
    printResult(res, json, ({ delegation }) => `Accepted delegation ${delegation.delegationId}.`)
  },

  'bot delegation reject': async ({ flags, client, json }) => {
    const delegationId = getOptionalStringFlag(flags, 'id')?.trim()
    if (!delegationId) {
      throw new RuntimeClientError('invalid_argument', 'Missing --id <D-xxx>')
    }
    const feedback = getOptionalStringFlag(flags, 'feedback')?.trim()
    const res = await callBots<{ delegation: PelagoDelegationRecord }>(
      client,
      'bots.delegation.action',
      { delegationId, action: 'reject', ...(feedback ? { feedback } : {}), ...pelagoCliBotCaller() }
    )
    printResult(res, json, ({ delegation }) =>
      delegation.status === 'escalated'
        ? `Delegation ${delegation.delegationId} exceeded max revisions and was escalated.`
        : `Requested rework (${delegation.revisionCount}/${delegation.maxRevisions}) for ${delegation.delegationId}.`
    )
  },

  'bot delegation cancel': async ({ flags, client, json }) => {
    const delegationId = getOptionalStringFlag(flags, 'id')?.trim()
    if (!delegationId) {
      throw new RuntimeClientError('invalid_argument', 'Missing --id <D-xxx>')
    }
    const feedback = getOptionalStringFlag(flags, 'feedback')?.trim()
    const res = await callBots<{ delegation: PelagoDelegationRecord }>(
      client,
      'bots.delegation.action',
      { delegationId, action: 'cancel', ...(feedback ? { feedback } : {}), ...pelagoCliBotCaller() }
    )
    printResult(res, json, ({ delegation }) => `Canceled delegation ${delegation.delegationId}.`)
  }
}
