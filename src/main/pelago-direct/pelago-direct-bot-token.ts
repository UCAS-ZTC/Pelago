// Bot-identity-only `ORCA_BOT_TOOLS_TOKEN` minting, live per-call re-validation, and secret-scrubbing helpers for Pelago Direct.
import type { Bot } from '../../shared/bot-types'
import { botToolRelay } from '../bots/tool-relay/bot-tool-relay'
import { SessionMcpTools } from '../mcp-servers/session-mcp-tools'

/** Mints a bot-identity-only `ORCA_BOT_TOOLS_TOKEN` without exposing Host MCP relay folders or reading bot-tools.json. */
export function mintPelagoDirectBotIdentityTools(
  bot: Pick<Bot, 'id' | 'paused'> | null,
  launchDirectory: string
): Promise<SessionMcpTools> {
  if (!bot || bot.paused) {
    return Promise.resolve(SessionMcpTools.none)
  }
  return SessionMcpTools.for(
    botToolRelay,
    { bot: { botId: bot.id, folder: launchDirectory }, agent: 'pelago-direct' },
    { own: [] }
  )
}

/** Re-validates live bot identity, `!paused`, and `actsForOwner === true` before exposing `botToolsToken` to a shell call. */
export function resolveLiveDirectBotToolsToken(args: {
  sessionBotToken?: string
  initialBotId?: string | null
  readBot?: () => Bot | null
  fallbackBot?: Bot | null
  readActsForOwner?: () => boolean
}): string | undefined {
  const token = args.sessionBotToken?.trim()
  if (!token || !args.initialBotId) {
    return undefined
  }
  const liveBot = args.readBot ? args.readBot() : (args.fallbackBot ?? null)
  if (!liveBot || liveBot.id !== args.initialBotId || liveBot.paused) {
    return undefined
  }
  // Fail closed unless `readActsForOwner` explicitly returns true.
  if (args.readActsForOwner?.() !== true) {
    return undefined
  }
  return token
}

/** Builds a fail-closed `readActsForOwner` callback bound to `initialBotId` (deleted/swapped bot returns false). */
export function createDirectActsForOwnerReader(args: {
  sessionId: string
  initialBotId: string | null
  readLiveBot: () => Bot | null
  readSessionActsForOwner?: (sessionId: string) => boolean
}): () => boolean {
  return () => {
    const liveBot = args.readLiveBot()
    if (args.initialBotId !== null && (!liveBot || liveBot.id !== args.initialBotId)) {
      return false
    }
    return args.readSessionActsForOwner
      ? args.readSessionActsForOwner(args.sessionId)
      : args.initialBotId === null && liveBot === null
  }
}

/** Merges any stored/active bot tools tokens into `secrets` so tool, shell, and MCP outputs never echo them. */
export function withDirectBotTokenSecret(
  secrets: readonly string[] | undefined,
  ...tokens: readonly (string | undefined)[]
): readonly string[] {
  const base = secrets ?? []
  const extra: string[] = []
  for (const raw of tokens) {
    const trimmed = raw?.trim()
    if (trimmed && !base.includes(trimmed) && !extra.includes(trimmed)) {
      extra.push(trimmed)
    }
  }
  return extra.length > 0 ? [...base, ...extra] : base
}
