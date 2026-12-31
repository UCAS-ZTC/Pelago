// Which chat a request at the tool entrance comes from. The relay's token names only the employee, so every chat gets
// an address of its own with a key nobody can guess. The model is never asked which chat it is in: an employee
// answering a stranger could otherwise name the chat with the owner. Only a hash of the key is kept.
import { createHash, randomBytes } from 'node:crypto'

const PATH_RE = /^\/employee-tools\/([A-Za-z0-9_-]{43})\/mcp(?:\?.*)?$/

export type ToolEntranceChat = { sessionId: string; botId: string }

export type ToolEntranceKeyStore = {
  save: (row: ToolEntranceChat & { keyHash: string }) => Promise<unknown>
  find: (keyHash: string) => Promise<ToolEntranceChat | null>
}

const hashOf = (key: string): string => createHash('sha256').update(key).digest('hex')

/** The key a request path carries; null for a path that is not the entrance's. */
export function toolEntranceKeyOf(path: string): string | null {
  return PATH_RE.exec(path)?.[1] ?? null
}

export class ToolEntranceKeys {
  private readonly byHash = new Map<string, ToolEntranceChat>()
  private readonly keyOf = new Map<string, { key: string; botId: string }>()

  constructor(private readonly store: ToolEntranceKeyStore) {}

  /** The chat's address on the relay; the same one for as long as the app runs. */
  async pathFor(chat: ToolEntranceChat): Promise<string> {
    const known = this.keyOf.get(chat.sessionId)
    if (known?.botId === chat.botId) {
      return `/employee-tools/${known.key}/mcp`
    }
    const key = randomBytes(32).toString('base64url')
    const keyHash = hashOf(key)
    // An agent that outlives the app comes back with the same address, so it has to be known then too.
    await this.store
      .save({ ...chat, keyHash })
      .catch((error: unknown) => console.warn('[tool-entrance] a chat key could not be saved', error))
    if (known) {
      this.byHash.delete(hashOf(known.key))
    }
    this.keyOf.set(chat.sessionId, { key, botId: chat.botId })
    this.byHash.set(keyHash, chat)
    return `/employee-tools/${key}/mcp`
  }

  /** The chat of `key`, only for the employee the token names. */
  async chatOf(key: string, botId: string): Promise<ToolEntranceChat | null> {
    const keyHash = hashOf(key)
    const chat = this.byHash.get(keyHash) ?? (await this.store.find(keyHash).catch(() => null))
    return chat?.botId === botId ? chat : null
  }
}
