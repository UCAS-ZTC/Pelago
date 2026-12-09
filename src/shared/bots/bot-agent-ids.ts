// Leaf module defining the 24 supported bot harness identifiers (avoids schema import cycles).
import type { NativeChatAgent } from '../agent-launch/permissions/agent-chat-permission-support'

/** Native-chat agents a bot cannot run on yet; each waits on a live check of its preamble delivery. */
export const BOT_HELD_BACK_AGENTS = [] as const

/** Bots run in a native chat; every native-chat agent but the held-back ones. */
export const BOT_AGENTS = [
  'claude',
  'codex',
  'antigravity',
  'grok',
  'opencode',
  'omp',
  'pi',
  'cursor',
  'hermes',
  'copilot',
  'opencode2',
  'kimi',
  'kiro',
  'aug',
  'goose',
  'kilo',
  'mimo-code',
  'droid',
  'qwen-code',
  'cline',
  'devin',
  'codebuddy',
  'dsh',
  'pelago-direct'
] as const satisfies readonly Exclude<NativeChatAgent, (typeof BOT_HELD_BACK_AGENTS)[number]>[]

export type BotAgent = (typeof BOT_AGENTS)[number]
