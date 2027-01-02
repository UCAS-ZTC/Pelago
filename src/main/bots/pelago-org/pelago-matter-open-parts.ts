// Parts of a task that are still open when it is handed in or accepted: who reads the report sees them, and who accepts
// says what becomes of them. Nothing is stopped silently.
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  DELEGATION_OPEN_PARTS_CODE,
  MAX_SHOWN_PARTS,
  OPEN_PARTS_KEY,
  OPEN_TASK_STATUSES,
  type DelegationOpenPartsData,
  type MatterStopItem,
  type OpenPartsChoice
} from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import { delegationReportVersion } from '../../../shared/ztc-bots/pelago-delegation-correction'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import { parseDelegationResultObject } from './pelago-delegation-deliverables'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'

export async function listOpenParts(
  deps: Pick<PelagoSupervisorDeps, 'store' | 'listBots'>,
  delegationId: string
): Promise<MatterStopItem[]> {
  const below = (await deps.store().listTasksBelow?.([delegationId])) ?? []
  const names = new Map(deps.listBots().map((bot) => [bot.id, bot.name]))
  return below
    .filter((task) => OPEN_TASK_STATUSES.includes(task.status))
    .map((task) => ({
      kind: 'task' as const,
      id: task.delegationId,
      title: task.title,
      who: names.get(task.assigneeBotId) ?? task.assigneeBotId
    }))
}

export function openPartsLine(parts: readonly MatterStopItem[]): string {
  const shown = parts
    .slice(0, MAX_SHOWN_PARTS)
    .map(({ id, title, who }) => `"${inlineUntrusted(title, 120)}" (${who ?? '?'}, ${id})`)
  const more = parts.length - shown.length
  return `${parts.length} ${parts.length === 1 ? 'part is' : 'parts are'} still open: ${shown.join('; ')}${more > 0 ? `; and ${more} more` : ''}`
}

export class DelegationOpenPartsError extends Error {
  readonly code = DELEGATION_OPEN_PARTS_CODE
  readonly data: DelegationOpenPartsData

  constructor(delegationId: string, parts: MatterStopItem[], caller: Pick<Bot, 'agent'> | null) {
    const say = callsPelagoTools(caller?.agent)
      ? (choice: OpenPartsChoice) => `\`open_parts: "${choice}"\``
      : (choice: OpenPartsChoice) => `\`--open-parts ${choice}\``
    super(
      `Not accepted yet: below ${delegationId}, ${openPartsLine(parts)}. ` +
        `Accept again with ${say('stop')} to stop them, or with ${say('keep')} to let them go on.`
    )
    this.name = 'DelegationOpenPartsError'
    this.data = { code: DELEGATION_OPEN_PARTS_CODE, delegationId, parts }
  }
}

/** The open parts an acceptance has to stop; none when they go on. */
export async function openPartsToStop(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  choice: OpenPartsChoice | undefined,
  caller: Bot | null
): Promise<MatterStopItem[]> {
  if (choice === 'keep') {
    return []
  }
  const parts = await listOpenParts(deps, record.delegationId)
  if (parts.length > 0 && !choice) {
    throw new DelegationOpenPartsError(record.delegationId, parts, caller)
  }
  return parts
}

/** The report with the parts that are open now; without the field when none is. */
export async function withOpenParts(
  deps: Pick<PelagoSupervisorDeps, 'store' | 'listBots'>,
  delegationId: string,
  result: Record<string, unknown> | undefined
): Promise<Record<string, unknown> | undefined> {
  const parts = await listOpenParts(deps, delegationId).catch((): MatterStopItem[] => [])
  if (parts.length > 0) {
    return { ...result, [OPEN_PARTS_KEY]: parts.map(({ id, title, who }) => ({ id, title, who })) }
  }
  if (!result || !(OPEN_PARTS_KEY in result)) {
    return result
  }
  const { [OPEN_PARTS_KEY]: _settled, ...rest } = result
  return rest
}

/** A part was handed in or settled: reports above it that were handed in before tell the new number. */
export async function refreshOpenPartsAbove(
  deps: Pick<PelagoSupervisorDeps, 'store' | 'listBots'>,
  delegation: Pick<PelagoDelegationRecord, 'parentDelegationId'>,
  now: number
): Promise<void> {
  const store = deps.store()
  let parentId = delegation.parentDelegationId
  for (let hop = 0; hop < 16 && parentId; hop += 1) {
    const parent = await store.getDelegation(parentId)
    if (
      (parent?.status === 'submitted' || parent?.status === 'accepted') &&
      parent.resultJson?.includes(OPEN_PARTS_KEY)
    ) {
      const next = await withOpenPartsJson(deps, parentId, parent.resultJson)
      await store.updateDelegation(
        parentId,
        { resultJson: next, lastActivityAt: parent.lastActivityAt },
        now,
        [parent.status],
        // A correction that came meanwhile carries its own number.
        delegationReportVersion(parent)
      )
    }
    parentId = parent?.parentDelegationId ?? null
  }
}

export async function withOpenPartsJson(
  deps: Pick<PelagoSupervisorDeps, 'store' | 'listBots'>,
  delegationId: string,
  resultJson: string | null
): Promise<string | null> {
  const before = parseDelegationResultObject(resultJson) ?? undefined
  const after = await withOpenParts(deps, delegationId, before)
  return after === before ? resultJson : JSON.stringify(after)
}
