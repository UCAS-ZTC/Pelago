// ACP agents whose CLI does not load per-session MCP servers passed by Orca/Pelago.
// Mirrors `botToolsOff` in auggie/cline/devin launch specs so renderer, mobile, and the
// Phase 3 autonomous router share one canonical list.

export const BOT_TOOLS_OFF_AGENTS = ['aug', 'cline', 'devin'] as const
export type BotToolsOffAgent = (typeof BOT_TOOLS_OFF_AGENTS)[number]

export function isBotToolsOffAgent(agent: string): agent is BotToolsOffAgent {
  return (BOT_TOOLS_OFF_AGENTS as readonly string[]).includes(agent)
}
