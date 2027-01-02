// What Settings, Storage shows about the move of the data folders.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const PelagoDataMoveStatusParams = lazyZodSchema(() => z.object({}).strict())

export type PelagoDataMovePutOffReason =
  | 'later'
  | 'pelago-running'
  | 'terminals-running'
  | 'no-space'
  | 'target-exists'
  | 'not-a-local-disk'
  | 'folder-is-a-link'
  | 'file-unreadable'
  | 'keeps-changing'
  | 'keys-do-not-open'
  | 'copy-differs'
  | 'failed'

/** Names of files the owner may want to look at. */
export type PelagoDataMoveRemarks = {
  damagedDatabases: string[]
  unknownTables: string[]
  notCopied: string[]
  linksNotMade: string[]
  separatedFiles: string[]
  namesOldFolder: string[]
  longPaths: string[]
  notText: string[]
}

export type PelagoDataMoveSummary = {
  movedAt: string
  employees: number
  chats: number
  files: number
  bytes: number
  oldFolders: string[]
  newFolders: string[]
  leftOut: { path: string; what: string; size: number }[]
  /** Tools whose saved values did not open before the move either. */
  unopenedToolKeys: number
  remarks: PelagoDataMoveRemarks
}

export type PelagoDataMoveStatus =
  /** Another system, a company that began in the new folders, or a version without the move. */
  | { state: 'not-used' }
  /** The old folders are in force. */
  | {
      state: 'waiting'
      putOff: { reason: PelagoDataMovePutOffReason; detail: string | null; at: string } | null
    }
  | { state: 'moved'; summary: PelagoDataMoveSummary }
