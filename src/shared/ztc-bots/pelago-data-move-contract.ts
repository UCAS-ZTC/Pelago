// What Settings, Storage shows about the move of the data folders.
import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const PelagoDataMoveStatusParams = lazyZodSchema(() => z.object({}).strict())
export const PelagoDataMovePrepareEarlierParams = lazyZodSchema(() => z.object({}).strict())
export const PelagoDataMoveTakeOverParams = lazyZodSchema(() =>
  z.object({ path: z.string().min(1).max(32_768) }).strict()
)
export const PelagoDataMoveDeleteOldParams = lazyZodSchema(() =>
  z.object({ forGood: z.boolean() }).strict()
)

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
  | 'state-damaged'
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
  /** Chats with Claude whose transcript could not follow. */
  cutTranscripts: number
  remarks: PelagoDataMoveRemarks
}

/** The backup. `canTake`: a file of an employee that can be brought into the new folder. */
export type PelagoOldFolders =
  | { state: 'gone' }
  | {
      state: 'kept'
      changes: { path: string; kind: 'new' | 'changed' | 'gone'; canTake: boolean }[]
      moreChanges: number
      canDelete: boolean
    }

/** `beside`: the new file was changed as well, so the old one got a name of its own. */
export type PelagoDataMoveTaken = { path: string; beside: boolean }

export type PelagoDataMoveDeleted = { result: 'deleted' | 'too-big' | 'still-needed' }

export type PelagoDataMoveStatus =
  /** Another system, a company that began in the new folders, or a version without the move. */
  | { state: 'not-used' }
  /** The old folders are in force. */
  | {
      state: 'waiting'
      putOff: { reason: PelagoDataMovePutOffReason; detail: string | null; at: string } | null
    }
  | {
      state: 'moved'
      summary: PelagoDataMoveSummary
      old: PelagoOldFolders
      canPrepareEarlier: boolean
    }
