// Which rows there are, where they stand, and how they are found. No row is invented and none is merged.
import { describe, expect, it } from 'vitest'
import { getPreflightIntegrationStatuses } from '@/components/integrations/source-control/integrations-pane-status'
import type { McpServerView } from '@/runtime/mcp-servers/mcp-servers-client'
import type { PelagoCompanyToolRow } from '../../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoCredentialVaultSummary } from '../../../../shared/ztc-bots/pelago-credential-vault-schema'
import { onlineServices } from './online-service-rows'
import { inPlace, nameOfRow, NO_SEARCH, shownRows, toolOfServer, toolsRows, type RowPlaces } from './tools-list-rows'

const tool = (over: Partial<PelagoCompanyToolRow> = {}): PelagoCompanyToolRow => ({
  id: 't1', kind: 'tool_server', name: 'Orders', where: 'https://orders.example.com/mcp', state: 'works', problem: null, detail: null,
  checkedAt: 1, forWhom: { who: 'everyone' }, addedBy: null, addedAt: 1, registered: 'known', plugin: null, howToUse: null, limited: null,
  asksFirst: true, lastUse: null, recentUses: 0, proposalId: null, changesToolId: null, ...over
})
const entry = (over: Partial<PelagoCredentialVaultSummary> = {}): PelagoCredentialVaultSummary => ({
  id: 'v1', label: 'Mailbox', category: 'email', serviceName: 'Mail', loginIdentifier: 'ops@example.com', url: null, notesNonSecret: null, tags: [],
  visibility: 'owner_only', authorizedDepartmentIds: [], authorizedBotIds: [], hasSecret: true, hasSecondarySecret: false, hasRecoveryNotes: false,
  createdAt: 1, updatedAt: 1, ...over
})
const NONE = { tools: [], isElsewhere: false, entries: [], servers: [], online: [] }
const names = { employees: new Map([['b1', 'Nora']]), departments: new Map<string, string>() }

/** What the program that looks for gh, glab and the stored keys answers. */
const preflight = (over: Record<string, unknown> = {}) =>
  getPreflightIntegrationStatuses(
    {
      git: { installed: true },
      gh: { installed: true, authenticated: true },
      glab: { installed: false, authenticated: false },
      bitbucket: { configured: false, authenticated: false, account: null, baseUrl: null, tokenConfigured: false },
      azureDevOps: { configured: false, authenticated: false, account: null, baseUrl: null, tokenConfigured: false },
      gitea: { configured: true, authenticated: false, account: null, baseUrl: 'https://git.acme.dev', tokenConfigured: true },
      ...over
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the parts the page reads.
    } as never,
    new Set()
  )

describe('the rows', () => {
  it('join the three sources without inventing or merging any', () => {
    const rows = toolsRows('local', {
      ...NONE,
      tools: [tool(), tool({ id: 'v2', kind: 'web_service', name: 'GitHub' })],
      entries: [
        entry(),
        entry({ id: 'v2', label: 'GitHub', proxy: { enabled: true } as never }),
        // The key of a tool service belongs to it and is no login.
        entry({ id: 'v3', label: 'Orders', toolServer: { serverId: 't1', host: 'orders.example.com' } })
      ],
      online: onlineServices({ preflight: preflight(), linear: null, jira: null })
    })
    expect(rows.map(({ key }) => key)).toEqual([
      'local:tool_server:t1', 'local:web_service:v2', 'local:github', 'local:gitea', 'local:login:v1'
    ])
  })

  it('show a request to change a tool on that tool, and any other request by itself', () => {
    const ask = (id: string, changesToolId: string | null) =>
      tool({ id, proposalId: id, changesToolId, state: 'waiting_for_owner', name: id })
    const rows = toolsRows('local', { ...NONE, tools: [ask('p1', 't1'), ask('p2', null), ask('p3', 'gone'), tool()] })
    expect(rows.map((row) => [row.key, row.is === 'tool' && row.request?.id])).toEqual([
      ['local:tool_server:p2', undefined], ['local:tool_server:p3', undefined], ['local:tool_server:t1', 'p1']
    ])
  })

  it('stand with what needs the owner first, and then keep their places', () => {
    const places: RowPlaces = new Map()
    const read = (tools: PelagoCompanyToolRow[]) => inPlace(toolsRows('local', { ...NONE, tools }), places).map(nameOfRow)
    const [a, b, c] = [tool({ id: 'a', name: 'Alpha' }), tool({ id: 'b', name: 'Beta', state: 'fails' }), tool({ id: 'c', name: 'Gamma' })]
    expect(read([c, a, b])).toEqual(['Beta', 'Alpha', 'Gamma'])
    expect(read([c, a, { ...b, state: 'works' }])).toEqual(['Beta', 'Alpha', 'Gamma'])
    expect(read([{ ...c, state: 'fails' }, a, b, tool({ id: 'd', name: 'Delta' })])).toEqual(['Beta', 'Alpha', 'Delta', 'Gamma'])
  })

  it('are found by name, address, account and text, and by kind', () => {
    const rows = toolsRows('local', {
      ...NONE,
      tools: [tool({ howToUse: 'Looks up parcels' }), tool({ id: 'c1', kind: 'computer', name: 'Box', where: 'root@203.0.113.7' })],
      entries: [entry()],
      online: onlineServices({ preflight: null, linear: null, jira: { connected: true, viewer: null, sites: [{ id: 's1', siteUrl: 'https://acme.atlassian.net', email: 'kim@acme.dev', displayName: 'Kim', accountId: 'x' }] } })
    })
    const found = (over: Partial<typeof NO_SEARCH>) => shownRows(rows, { ...NO_SEARCH, ...over }).map(nameOfRow)
    expect(found({})).toEqual(['Orders', 'Box', 'Jira'])
    expect(found({ query: 'PARCELS' })).toEqual(['Orders'])
    expect(found({ query: '203.0' })).toEqual(['Box'])
    expect(found({ query: 'kim@' })).toEqual(['Jira'])
    expect(found({ filter: 'computer' })).toEqual(['Box'])
    expect(found({ filter: 'online' })).toEqual(['Jira'])
    expect(found({ filter: 'logins' })).toEqual(['Mailbox'])
    expect(found({ filter: 'logins', category: 'other' })).toEqual([])
  })

  it('of another computer say nothing of approval or use, only what its list tells', () => {
    const server: McpServerView = { id: 't9', name: 'linear', detail: 'https://mcp.linear.app/mcp', transport: 'http', remote: true, agentsOff: [], workspaces: { later: true, on: [], off: [] }, sharedProcess: false }
    expect(toolOfServer(server, undefined, names)).toMatchObject({ name: 'Linear', state: 'not_tried', registered: 'unknown' })
    expect(toolOfServer({ ...server, signIn: { state: 'signed-out' } as never }, undefined, names)).toMatchObject({ state: 'fails', problem: 'sign_in_needed' })
    expect(toolOfServer({ ...server, forWhom: { who: 'employees', employeeIds: ['b1', 'b2'] } }, { kind: 'failed', why: 'timed_out' }, names)).toMatchObject({
      problem: 'timed_out', forWhom: { who: 'employees', ids: ['b1', 'b2'], names: ['Nora', 'b2'] }
    })
  })
})

describe('online services', () => {
  it('are listed when connected or broken, never when there is nothing yet', () => {
    const states = (over?: Record<string, unknown>) =>
      onlineServices({ preflight: preflight(over), linear: { connected: false, viewer: null }, jira: null }).map(({ provider, state }) => [provider, state])
    // gh is signed in; Gitea has a key that was refused.
    expect(states()).toEqual([['github', 'connected'], ['gitea', 'fails']])
    expect(states({ gh: { installed: true, authenticated: false }, gitea: undefined })).toEqual([])
  })

  it('have one row for each site or workspace, and tell a stored key from a tried one', () => {
    const site = (id: string) => ({ id, siteUrl: `https://${id}.atlassian.net`, email: `${id}@acme.dev`, displayName: id, accountId: id })
    const read = onlineServices({
      preflight: null,
      linear: { connected: true, viewer: null, workspaces: [{ id: 'w1', organizationId: 'o', organizationName: 'Acme', displayName: 'Kim', email: null }] },
      jira: { connected: true, viewer: null, sites: [site('one'), site('two')] }
    })
    expect(read.map(({ name, accountId, address, state }) => [name, accountId, address, state])).toEqual([
      ['Linear', 'w1', 'linear.app', 'configured'],
      ['Jira', 'one', 'one.atlassian.net', 'configured'],
      ['Jira', 'two', 'two.atlassian.net', 'configured']
    ])
  })
})
