// Finds the tool that is there already, so that one server or service is not saved twice.
import type { PelagoCompanyToolDraft } from '../../../shared/ztc-bots/pelago-company-tool'
import { vaultCallAddress } from '../../../shared/ztc-bots/pelago-credential-vault-proxy'
import { readHostEntries } from '../../mcp-servers/mcp-host-list'
import type { CompanyToolContext } from './pelago-company-tool-context'

const addressOnly = (url: string): string => url.split(/[?#]/, 1)[0]!.replace(/\/+$/, '').toLowerCase()

/** What makes two drafts the same tool: the address, or the host and the account. */
export function companyToolKey(draft: PelagoCompanyToolDraft): string {
  switch (draft.kind) {
    case 'computer':
      return `computer ${draft.user}@${draft.host.toLowerCase()}:${draft.port}`
    case 'web_service':
      return `web_service ${vaultCallAddress(draft.address) ?? draft.address}`
    case 'tool_server':
      return draft.run.by === 'url'
        ? `tool_server ${addressOnly(draft.run.url)}`
        : `tool_server ${[draft.run.command, ...draft.run.args.filter((arg) => !arg.startsWith('-'))].join(' ')}`
  }
}

export async function findSameTool(
  draft: PelagoCompanyToolDraft,
  { store, listFolder }: CompanyToolContext
): Promise<{ id: string; name: string } | null> {
  const wanted = companyToolKey(draft)
  if (draft.kind === 'tool_server') {
    const { entries } = await readHostEntries(listFolder)
    const same = entries.find(({ server }) => {
      const own =
        'url' in server
          ? `tool_server ${addressOnly(server.url)}`
          : `tool_server ${[server.command, ...server.args.filter((arg) => !arg.startsWith('-'))].join(' ')}`
      return own === wanted
    })
    return same ? { id: same.id, name: same.server.name } : null
  }
  const { entries } = await store.listEntries()
  const same = entries.find(({ computer, proxy }) =>
    draft.kind === 'computer'
      ? computer && `computer ${computer.user}@${computer.host.toLowerCase()}:${computer.port}` === wanted
      : proxy?.mainCall && `web_service ${proxy.mainCall.address}` === wanted
  )
  return same ? { id: same.id, name: same.label } : null
}
