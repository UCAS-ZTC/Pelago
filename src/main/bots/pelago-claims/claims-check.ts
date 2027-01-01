// Compares what an employee hands in with Pelago's own record: the chat rows of the task and the files on this computer.
// The same for a handed-out task, a scheduled run and a workflow step, on every engine.
import type { BotAgent } from '../../../shared/bot-types'
import { parseClaimsMark, type PelagoClaimsMark } from '../../../shared/ztc-bots/pelago-claims-mark'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { lookForFiles, mayHoldNewFile } from './claims-files'
import { claimsIn } from './claims-in-report'
import { readOrder } from './claims-order'
import { foldersIn, WorkRecordReader, type WorkRecord } from './claims-record'
import { commandsAFile } from './claims-save-order'
import { judgeClaims } from './claims-verdict'

/** Each leaves a row for every call. Of another program nobody can say that nothing ran. */
const LEAVES_A_ROW_PER_CALL: ReadonlySet<BotAgent> = new Set<BotAgent>(['pelago-direct', 'claude', 'codex', 'antigravity'])

const ROW_WAITS = 10
const ROW_WAIT_MS = 200

export type WorkRecordRequest = {
  sessionIds: readonly string[]
  /** For a chat that is older than the work. */
  since?: number
  /** The report comes out of a running turn: the record counts once it shows that call. */
  isHandingIn?: boolean
}

async function readOnce({ sessionIds, since }: WorkRecordRequest): Promise<WorkRecordReader | null> {
  const host = getStructuredAgentSessionHost()
  if (!host || sessionIds.length === 0) {
    return null
  }
  const reader = new WorkRecordReader()
  for (const sessionId of sessionIds) {
    const reads = await host.journalReads(sessionId)
    await reads.visitItems(
      { kinds: ['tool-call', 'diff', 'agent-start', 'message'], outputs: 'preview' },
      (_id, _sequence, body, _from, item) => {
        if (since === undefined || item.observedAt === undefined || item.observedAt >= since) {
          reader.add(body)
        }
      }
    )
  }
  return reader
}

/** Null when it cannot be read, or is not up to date. */
export async function readWorkRecord(request: WorkRecordRequest): Promise<WorkRecord | null> {
  try {
    for (let waits = 0; ; waits += 1) {
      const reader = await readOnce(request)
      if (!reader || !request.isHandingIn || reader.isHandingIn) {
        return reader?.read() ?? null
      }
      if (waits === ROW_WAITS) {
        return null
      }
      await new Promise((resolve) => setTimeout(resolve, ROW_WAIT_MS).unref())
    }
  } catch (error) {
    console.warn('[pelago-claims] could not read what was done', error)
    return null
  }
}

export type ClaimsCheck = {
  report: string
  /** The words of the task. */
  order: string
  agent: BotAgent
  /** When the work began. */
  since: number
  record: WorkRecord | null
  /** Folders the employee works in and hands over to. */
  homes: readonly string[]
  /** Names of the other employees: who tells of their work tells of no own. */
  people: readonly string[]
  /** Part of the work lies in a branch or on another machine. */
  elsewhere?: boolean
  toolsNotUsed?: readonly string[]
}

/** Null: nothing speaks against it. */
export async function checkClaims(check: ClaimsCheck): Promise<PelagoClaimsMark | null> {
  const { report, order, record, homes, people } = check
  if (!record) {
    return null
  }
  const claims = claimsIn(report)
  const asked = readOrder(order)
  const files = await lookForFiles(
    [...claims.files, ...asked.files.map((name) => ({ name }))],
    {
      homes,
      folders: [...new Set([...record.folders, ...foldersIn(report), ...foldersIn(order)])],
      elsewhere: homes.length === 0 || record.elsewhere || check.elsewhere === true
    },
    check.since
  )
  const finding = judgeClaims({
    report,
    claims,
    order: asked,
    orderText: order,
    files,
    record,
    seesEveryCall: LEAVES_A_ROW_PER_CALL.has(check.agent),
    people,
    lacksOrderedFile:
      record.change === 'no' && check.elsewhere !== true && commandsAFile(order) && !(await mayHoldNewFile(homes, check.since))
  })
  return parseClaimsMark({ ...finding, toolsNotUsed: check.toolsNotUsed ?? [] })
}
