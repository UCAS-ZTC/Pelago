// Whoever changes a number in one file of a job says too easily that all of them are up to date: a notice still named 40
// people when the list and the plan had been changed to 60. The record of file changes knows which files were made
// together, so the answer to the change names those nobody has touched since.
import { lstat } from 'node:fs/promises'
import { basename } from 'node:path'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import type { PelagoExecFileAfterSnapshot } from '../../../shared/ztc-bots/pelago-governance-contract'
import { sameSession } from '../bot-turn-for'
import { decodeFileAuditSnapshots, sameNormalizedPath } from './pelago-employee-file-undo-types'
import type { PelagoOrgRemote } from './pelago-org-ops'

const CHANGES_READ = 200
/** What an employee keeps for itself is no part of a job. */
const OWN_RECORDS = new Set(['agents.md', 'claude.md', 'soul.md', 'memory.md', 'bot.json'])

export type FileChange = PelagoExecFileAfterSnapshot & { canonicalPath: string; at: number }

/** Chat and turn with what was named there last, so that the same words do not stand under every edit. */
const named = new BoundedMap<string, string>({ maxEntries: 500 })

/** Chats whose files Pelago itself has just looked into, with the turn in which the employee puts right what it found. */
const lookedInto = new BoundedMap<string, { turnId: string | null }>({ maxEntries: 200 })

/** The next turn of this chat was told what is off in these files: no need to name the others under every edit. */
export const noteFilesLookedInto = (sessionId: string): void => void lookedInto.set(sessionId, { turnId: null })

function wasLookedInto(sessionId: string, turnId: string): boolean {
  const look = lookedInto.get(sessionId)
  if (!look || (look.turnId !== null && look.turnId !== turnId)) {
    lookedInto.delete(sessionId)
    return false
  }
  look.turnId = turnId
  return true
}

/** What an employee changed in one chat, newest first. */
export async function fileChangesInChat(
  org: Pick<PelagoOrgRemote, 'listFileAuditsBy'>,
  botId: string,
  sessionId: string
): Promise<FileChange[]> {
  return (await org.listFileAuditsBy(botId, CHANGES_READ)).flatMap((record): FileChange[] => {
    const change = decodeFileAuditSnapshots(record)
    return change?.after.sessionId && sameSession(change.after.sessionId, sessionId)
      ? [{ ...change.after, canonicalPath: change.canonicalPath, at: record.createdAt }]
      : []
  })
}

export const isOwnRecord = (path: string): boolean => OWN_RECORDS.has(basename(path).toLowerCase())

/** Null: the file is new in this turn, was made alone, or everything made with it was changed too. */
export async function filesMadeTogetherNote(
  org: Pick<PelagoOrgRemote, 'listFileAuditsBy'>,
  input: { botId: string; sessionId: string; turnId: string; path: string }
): Promise<string | null> {
  const { botId, sessionId, turnId, path } = input
  if (wasLookedInto(sessionId, turnId)) {
    return null
  }
  const changes = await fileChangesInChat(org, botId, sessionId)
  const isThis = (change: FileChange): boolean => sameNormalizedPath(change.canonicalPath, path)
  const earlierTurns = new Set(
    changes.filter((change) => isThis(change) && change.turnId !== turnId).map((change) => change.turnId)
  )
  const untouched: FileChange[] = []
  for (const change of changes) {
    const isSame = (other: FileChange): boolean => sameNormalizedPath(other.canonicalPath, change.canonicalPath)
    if (
      change.turnId &&
      earlierTurns.has(change.turnId) &&
      !isThis(change) &&
      !isOwnRecord(change.canonicalPath) &&
      !untouched.some(isSame) &&
      !changes.some((other) => other.turnId === turnId && isSame(other)) &&
      (await lstat(change.canonicalPath).catch(() => null))?.isFile()
    ) {
      untouched.push(change)
    }
  }
  const names = untouched.map((change) => `"${change.displayPath}"`).join(', ')
  const key = `${sessionId}:${turnId}`
  if (!names || named.get(key) === names) {
    return null
  }
  named.set(key, names)
  return `Made together with this file and not changed in this turn: ${names}. When the change touches them as well, look at each before you say that all is up to date.`
}
