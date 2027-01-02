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

type Change = PelagoExecFileAfterSnapshot & { canonicalPath: string }

/** Chat and turn with what was named there last, so that the same words do not stand under every edit. */
const named = new BoundedMap<string, string>({ maxEntries: 500 })

/** Null: the file is new in this turn, was made alone, or everything made with it was changed too. */
export async function filesMadeTogetherNote(
  org: Pick<PelagoOrgRemote, 'listFileAuditsBy'>,
  input: { botId: string; sessionId: string; turnId: string; path: string }
): Promise<string | null> {
  const { botId, sessionId, turnId, path } = input
  const changes = (await org.listFileAuditsBy(botId, CHANGES_READ)).flatMap((record): Change[] => {
    const change = decodeFileAuditSnapshots(record)
    return change?.after.sessionId && sameSession(change.after.sessionId, sessionId)
      ? [{ ...change.after, canonicalPath: change.canonicalPath }]
      : []
  })
  const isThis = (change: Change): boolean => sameNormalizedPath(change.canonicalPath, path)
  const earlierTurns = new Set(
    changes.filter((change) => isThis(change) && change.turnId !== turnId).map((change) => change.turnId)
  )
  const untouched: Change[] = []
  for (const change of changes) {
    const isSame = (other: Change): boolean => sameNormalizedPath(other.canonicalPath, change.canonicalPath)
    if (
      change.turnId &&
      earlierTurns.has(change.turnId) &&
      !isThis(change) &&
      !OWN_RECORDS.has(basename(change.canonicalPath).toLowerCase()) &&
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
