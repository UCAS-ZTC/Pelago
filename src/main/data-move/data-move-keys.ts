// The keys of the company during a move. Most sealed files open anywhere on this computer and are only
// copied. Keys of tools are sealed for one folder: they are opened and sealed again for the new one.
// No value leaves this file.
import { readdir, readFile, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { botToolCredentialsPath } from '../bots/bot-tool-credentials'
import {
  parseStoredFile,
  sealEntry,
  serializeStoredFile
} from '../bots/bot-tool-credential-envelope'
import { getSecretStore, hasSecretStore } from '../../shared/secure-storage/secret-store'
import { DataMovePutOff } from './data-move-put-off'

export type ResealedKeys = {
  text: string
  sealed: number
  /** Did not open before the move either; stay as they are. */
  unopened: number
}

export type DataMoveKeys = {
  /** Null when this process has no key to open anything, as in a rehearsal from the command line. */
  reseal: (from: string, to: string, text: string) => Promise<ResealedKeys | null>
}

export const noKeys: DataMoveKeys = { reseal: async () => null }

/** The name of the file in which a folder's keys lie. */
export const toolKeysFileOf = (folder: string): string => basename(botToolCredentialsPath(folder))

/** For the process that holds the computer's key: the app itself. */
export const keysOfThisProcess: DataMoveKeys = {
  reseal: async (from, to, text) => {
    if (!hasSecretStore() || !getSecretStore().isEncryptionAvailable()) {
      return null
    }
    const file = parseStoredFile(from, text)
    let sealed = 0
    let unopened = 0
    for (const [id, slot] of Object.entries(file.stored)) {
      if (slot.entry) {
        file.stored[id] = sealEntry(to, id, slot.entry)
        sealed += 1
      } else {
        unopened += 1
      }
    }
    const next = serializeStoredFile(file) ?? text
    // Opened once more from the text that is written, for the new folder.
    const check = parseStoredFile(to, next)
    const before = parseStoredFile(from, text)
    for (const [id, slot] of Object.entries(before.stored)) {
      if (slot.entry && !isDeepStrictEqual(check.stored[id]?.entry, slot.entry)) {
        throw new DataMovePutOff(
          'keys-do-not-open',
          'a key of a tool did not open for the new folder'
        )
      }
    }
    return { text: next, sealed, unopened }
  }
}

// What a value sealed by the app begins with: `v10`, as it is and as base64.
const SEALED_BASE64_RE = /(?:djEw|djEx)[A-Za-z0-9+/]{20,}={0,2}/g
const SEALED_HEADS = [Buffer.from('v10'), Buffer.from('v11')]
const MAX_SEALED_FILE_BYTES = 8 * 1024 * 1024

/** Opens the first sealed value it finds: the proof that the copied key file works. */
export async function opensASavedKey(
  folders: readonly string[],
  open: (sealed: Buffer) => unknown
): Promise<'opened' | 'nothing-sealed' | 'does-not-open'> {
  let found = false
  for (const folder of folders) {
    for (const name of await readdir(folder).catch(() => [])) {
      if (!/\.(?:enc|json|bak)$/.test(name)) {
        continue
      }
      for (const sealed of await sealedValues(join(folder, name))) {
        found = true
        try {
          open(sealed)
          return 'opened'
        } catch {
          // One broken value proves nothing; the next may open.
        }
      }
    }
  }
  return found ? 'does-not-open' : 'nothing-sealed'
}

async function sealedValues(path: string): Promise<Buffer[]> {
  const size = await stat(path).then(
    (stats) => (stats.isFile() ? stats.size : 0),
    () => 0
  )
  if (size === 0 || size > MAX_SEALED_FILE_BYTES) {
    return []
  }
  const content = await readFile(path)
  if (SEALED_HEADS.some((head) => content.subarray(0, 3).equals(head))) {
    return [content]
  }
  return [...content.toString('latin1').matchAll(SEALED_BASE64_RE)]
    .slice(0, 5)
    .map((match) => Buffer.from(match[0], 'base64'))
}
