// The saved keys of a tool server: which ones it names, and that they follow it to whoever may use it now.
import type { BotToolServer } from '../../../shared/bot-tools'
import type { PelagoCompanyToolDraft } from '../../../shared/ztc-bots/pelago-company-tool'
import { parseVaultRefTokens } from '../../../shared/ztc-bots/pelago-credential-vault-proxy'
import { hasToolServerVaultRefs, toolServerTexts } from '../../../shared/ztc-bots/pelago-tool-server-refs'
import { readHostEntries } from '../../mcp-servers/mcp-host-list'
import { readBotToolCredential } from '../bot-tool-credentials'
import type { CompanyToolContext } from './pelago-company-tool-context'
import { vaultVisibility } from './pelago-company-tool-visibility'

/** The server with the header values that are kept apart from the list. */
export function withStoredHeaders(server: BotToolServer, folder: string): BotToolServer {
  const stored = 'url' in server && server.credential ? readBotToolCredential(folder, server.credential) : null
  return 'url' in server && stored ? { ...server, headers: stored.headers } : server
}

export async function namesSavedKeys(serverId: string, listFolder: string): Promise<boolean> {
  const { entries } = await readHostEntries(listFolder)
  const server = entries.find((entry) => entry.id === serverId)?.server
  return server !== undefined && hasToolServerVaultRefs(withStoredHeaders(server, listFolder))
}

/** Saved keys the server no longer names go; the others follow it to whoever may use it now. */
export async function tidyKeysOf(
  serverId: string,
  { store, listFolder }: Pick<CompanyToolContext, 'store' | 'listFolder'>,
  { forWhom, howToUse }: Partial<Pick<PelagoCompanyToolDraft, 'forWhom' | 'howToUse'>>,
  added: readonly string[] = []
): Promise<void> {
  const { entries: servers } = await readHostEntries(listFolder)
  const server = servers.find((entry) => entry.id === serverId)?.server
  const used = new Set(
    (server ? toolServerTexts(withStoredHeaders(server, listFolder)) : []).flatMap((text) =>
      parseVaultRefTokens(text).map(({ entryRef }) => entryRef)
    )
  )
  const { entries } = await store.listEntries()
  for (const entry of entries.filter(
    ({ id, toolServer }) => toolServer?.serverId === serverId && !added.includes(id)
  )) {
    await (used.has(entry.id)
      ? store.upsertEntry({
          id: entry.id,
          label: entry.label,
          category: entry.category,
          serviceName: entry.serviceName,
          ...(forWhom ? vaultVisibility(forWhom) : {}),
          ...(howToUse === undefined ? {} : { howToUse })
        })
      : store.deleteEntry(entry.id))
  }
}
