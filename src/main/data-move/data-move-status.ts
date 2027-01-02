// Why a move was put off, kept beside the copy, so Settings can say it while the old folders are in
// force. The old folders themselves are never written.
import { mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { replaceFileText } from './data-move-disk'
import { stagedRecordFolder, type DataMovePlan } from './data-move-plan'
import { DataMovePutOff, type DataMovePutOffReason } from './data-move-put-off'

const PUT_OFF = 'put-off.json'

export type DataMovePutOffRecord = {
  reason: DataMovePutOffReason
  detail: string | null
  at: string
  /** What was counted, when it came that far. */
  bytes: number | null
}

export async function keepPutOff(
  plan: DataMovePlan,
  error: unknown,
  at: string,
  bytes: number | null
): Promise<DataMovePutOffRecord> {
  const record: DataMovePutOffRecord = {
    reason: error instanceof DataMovePutOff ? error.reason : 'failed',
    detail:
      error instanceof DataMovePutOff
        ? error.detail
        : error instanceof Error
          ? error.message
          : String(error),
    at,
    bytes
  }
  try {
    const folder = stagedRecordFolder(plan)
    await mkdir(folder, { recursive: true, mode: 0o700 })
    await replaceFileText(join(folder, PUT_OFF), `${JSON.stringify(record)}\n`)
  } catch {
    // A full disk or a folder nobody may write is then the reason itself; the window shows it.
  }
  return record
}

export async function readPutOff(plan: DataMovePlan): Promise<DataMovePutOffRecord | null> {
  try {
    const text = await readFile(join(stagedRecordFolder(plan), PUT_OFF), 'utf8')
    return JSON.parse(text) as DataMovePutOffRecord
  } catch {
    return null
  }
}

export const forgetPutOff = (plan: DataMovePlan): Promise<void> =>
  rm(join(stagedRecordFolder(plan), PUT_OFF), { force: true })
