// Where a tool server (MCP) of the owner's list may name a saved key with `${vault:<id>}`.
import type { BotToolServer } from '../bot-tools'
import { hasVaultRefToken } from './pelago-credential-vault-proxy'

export function toolServerTexts(server: BotToolServer): string[] {
  return 'url' in server
    ? [server.url, ...Object.values(server.headers ?? {})]
    : [...server.args, ...Object.values(server.env ?? {})]
}

export const hasToolServerVaultRefs = (server: BotToolServer): boolean =>
  toolServerTexts(server).some((text) => hasVaultRefToken(text))
