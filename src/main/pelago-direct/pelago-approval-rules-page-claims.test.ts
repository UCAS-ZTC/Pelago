// The page "Approval rules" tells the owner what is put to them first under each approval method. Each line of it is
// asked here of the code that decides; when one of these changes, `approval-rules-copy.ts` has to change with it.
import { afterEach, describe, expect, it } from 'vitest'
import { managerMayAnswer } from '../../shared/ztc-bots/pelago-approval-managers'
import type { PelagoGovernanceAction } from '../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../shared/ztc-bots/pelago-org-schema'
import { evaluateExternalWriteAccess } from '../bots/owner-named-places/external-write-evaluate'
import {
  setHostControlledBrowserBridge,
  type ControlledBrowserElementPreview
} from './pelago-direct-browser-port'
import type { ExecutionApprovalRequestInput } from './pelago-direct-exec-approval-request'
import { classifyExecutionGovernanceGate } from './pelago-direct-governance-policy'
import { decidedWithoutTheOwner } from './pelago-direct-owner-matters'
import { serverCallAsks } from './pelago-direct-server-governance'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'

const HOME = '/srv/mei/.orca/bots/mei'
type Permission = 'ask' | 'accept-edits' | 'full-access'

const scope = (governancePolicy: PelagoGovernancePolicy, permissionMode: Permission) => ({
  launchDirectory: HOME,
  actsForOwner: true,
  governancePolicy,
  permissionMode,
  sessionId: 'page-claims',
  turnId: 't1',
  isStructuredWorkerSession: false
})

const gate = (
  governancePolicy: PelagoGovernancePolicy,
  toolName: string,
  args: Record<string, unknown>,
  options: { permissionMode?: Permission; mcp?: 'look' | 'change'; isManager?: boolean } = {}
): string => {
  const decision = classifyExecutionGovernanceGate({
    ...scope(governancePolicy, options.permissionMode ?? 'ask'),
    toolName,
    args,
    isCompanyBot: true,
    isAuthorizedSharedDeliverableWrite: false,
    allowAutonomousA2a: options.isManager,
    ...(options.mcp ? { mcpMeta: mcpTool(options.mcp) } : {})
  })
  return decision.mode === 'governance_proposal' ? 'asks' : decision.mode
}

const mcpTool = (kind: 'look' | 'change') =>
  ({
    qualifiedName: `crm_${kind}`,
    serverId: 's1',
    serverName: 'crm',
    serverDigest: 'd1',
    serverSource: 'host',
    rawToolName: kind === 'look' ? 'list_orders' : 'update_order',
    displayToolName: kind === 'look' ? 'list_orders' : 'update_order',
    readOnlyHint: false,
    destructiveHint: false
  }) as never

/** What the chat itself still does after the company's rules let a step through. */
const inChat = (toolName: string, args: Record<string, unknown>, permissionMode: Permission): string =>
  classifyDirectToolPolicy(toolName, args, {
    ...scope('autonomous', permissionMode),
    interactionMode: 'default',
    readOnlyMode: null,
    alwaysAllowed: new Set(),
    isBotSession: true
  }).decision

function showPage(element: Partial<ControlledBrowserElementPreview>, currentUrl: string): void {
  setHostControlledBrowserBridge({
    peekTarget: () => ({
      hasOpenPage: true,
      currentUrl,
      pageTitle: 'Page',
      challengeDetected: false,
      element: { ref: 'e1', tag: 'button', role: 'button', label: '', ...element },
      filledIn: []
    })
  } as never)
}

afterEach(() => setHostControlledBrowserBridge(null))

describe('"Ask every time"', () => {
  it.each<[string, string, Record<string, unknown>, 'look' | undefined]>([
    ['creating a file', 'write_file', { path: 'note.md' }, undefined],
    ['deleting a file', 'delete_file', { path: 'note.md' }, undefined],
    ['a command that does more than look', 'run_shell', { command: 'npm test' }, undefined],
    ['searching the web', 'web_search', { query: 'tides' }, undefined],
    ['fetching a page', 'web_fetch', { url: 'https://example.com/a' }, undefined],
    ['looking something up with an external tool', 'crm_look', {}, 'look'],
    ['looking something up in a saved service', 'vault_http_request', { credential_ref: 'crm', url: 'https://api.example.com/a' }, undefined],
    ['sending a file to a chat app', 'im_send_file', { path: 'a.pdf' }, undefined],
    ['work for an outside team', 'a2a_delegate', { peer_id: 'p1', prompt: 'x' }, undefined],
    ['a scheduled task', 'automation_create', { name: 'Morning', trigger: '0 9 * * *' }, undefined]
  ])('asks about %s, also with full access', (_what, tool, args, mcp) => {
    expect(gate('approval', tool, args, { mcp })).toBe('asks')
    expect(gate('approval', tool, args, { mcp, permissionMode: 'full-access' })).toBe('asks')
  })

  it('asks about every server, and about clicks', () => {
    expect(serverCallAsks({ computer: { use: 'free' } as never, isLook: true }, 'approval')).toBe(true)
    showPage({ tag: 'a', role: 'link', label: 'Next', href: '/b' }, 'https://example.com/a')
    expect(gate('approval', 'browser_click', { ref: 'e1' })).toBe('asks')
  })

  it('does not ask about looking at files, opening a page or a message to a colleague', () => {
    expect(gate('approval', 'read_file', { path: 'note.md' })).toBe('pass')
    expect(gate('approval', 'browser_open', { url: 'https://example.com/a' })).toBe('pass')
    expect(gate('approval', 'teammate_send', { to: 'Lin', body: 'Hello' })).toBe('pass')
    expect(gate('approval', 'delegation_dispatch', { to: 'Lin' })).toBe('pass')
  })
})

describe('"Employees decide"', () => {
  it('asks before an order, a payment, or a form that is filled in and sent at once', () => {
    showPage({ label: 'Pay now' }, 'https://shop.example.com/checkout')
    expect(gate('autonomous', 'browser_click', { ref: 'e1' }, { permissionMode: 'full-access' })).toBe('asks')
    showPage({ tag: 'input', role: 'textbox', inputType: 'text', label: 'Name' }, 'https://example.com/form')
    expect(gate('autonomous', 'browser_type', { ref: 'e1', value: 'Mei', submit: true })).toBe('asks')
    // A plain button is left to the permission of the chat.
    showPage({ label: 'Submit' }, 'https://example.com/form')
    expect(gate('autonomous', 'browser_click', { ref: 'e1' })).toBe('pass')
    expect(inChat('browser_click', { ref: 'e1' }, 'ask')).toBe('ask')
    expect(inChat('browser_click', { ref: 'e1' }, 'full-access')).toBe('allow')
  })

  it('asks before a file with keys, also with full access', () => {
    expect(inChat('read_file', { path: '.env' }, 'ask')).toBe('ask')
    expect(inChat('read_file', { path: '.env' }, 'full-access')).toBe('ask')
  })

  it('asks before changes on a server marked so and before work for an outside team', () => {
    const change = (use: string) =>
      serverCallAsks({ computer: { use } as never, isLook: false }, 'autonomous')
    expect(change('ask')).toBe(true)
    expect(change('free')).toBe(false)
    expect(gate('autonomous', 'a2a_delegate', { peer_id: 'p1', prompt: 'x' })).toBe('asks')
    expect(gate('autonomous', 'a2a_delegate', { peer_id: 'p1', prompt: 'x' }, { isManager: true })).toBe('pass')
  })

  it('leaves commands, deletions, external tools and saved services to the permission of the chat', () => {
    for (const [tool, args] of [
      ['run_shell', { command: 'npm test' }],
      ['delete_file', { path: 'note.md' }],
      [
        'vault_http_request',
        { credential_ref: 'crm', url: 'https://api.example.com/a', method: 'POST' }
      ]
    ] as const) {
      expect(gate('autonomous', tool, args), tool).toBe('pass')
      expect(inChat(tool, args, 'ask'), tool).toBe('ask')
      expect(inChat(tool, args, 'full-access'), tool).toBe('allow')
    }
    expect(gate('autonomous', 'crm_change', {}, { mcp: 'change' })).toBe('pass')
  })

  it('does not ask about own files, the web and looking things up', () => {
    expect(gate('autonomous', 'web_search', { query: 'tides' })).toBe('pass')
    expect(gate('autonomous', 'crm_look', {}, { mcp: 'look' })).toBe('pass')
    expect(gate('autonomous', 'write_file', { path: 'note.md' })).toBe('pass')
    expect(inChat('write_file', { path: 'note.md' }, 'ask')).toBe('allow')
  })
})

describe('"Ask if important"', () => {
  const request = (over: Partial<ExecutionApprovalRequestInput>): ExecutionApprovalRequestInput => ({
    sessionId: 'page-claims',
    action: 'exec.shell',
    toolName: 'run_shell',
    targetId: 'x',
    summary: 'x',
    impactSummary: 'x',
    irreversible: true,
    argsPreview: '',
    fingerprint: 'f',
    governancePolicy: 'balanced',
    boundaryTarget: 'x',
    ...over
  })
  const reachesOwner = (over: Partial<ExecutionApprovalRequestInput>): boolean =>
    decidedWithoutTheOwner(request(over), { launchDirectory: HOME, actsForOwner: true }) === null

  it('puts the five kinds to the owner and refuses the rest without asking', () => {
    expect(reachesOwner({ boundary: 'outward', command: 'git push' })).toBe(true)
    expect(reachesOwner({ boundary: 'lasting_delete', command: 'rm -rf x' })).toBe(true)
    expect(reachesOwner({ boundary: 'system', command: 'apt install x' })).toBe(true)
    expect(reachesOwner({ boundary: 'outside_tool', toolName: 'crm_change', action: 'exec.mcp_tool' })).toBe(true)
    expect(reachesOwner({ boundary: 'outside_folder', targetPath: '/other/a.md' })).toBe(true)
    expect(reachesOwner({ boundary: 'secret' })).toBe(false)
    expect(reachesOwner({ boundary: 'unclear' })).toBe(false)
  })

  it('asks before an assigned external tool changes something, not before it looks', () => {
    expect(gate('balanced', 'crm_change', {}, { mcp: 'change' })).toBe('asks')
    expect(gate('balanced', 'crm_change', {}, { mcp: 'change', permissionMode: 'full-access' })).toBe('pass')
    expect(gate('balanced', 'crm_look', {}, { mcp: 'look' })).toBe('pass')
  })

  it('still asks about saved services with full access', () => {
    const args = { credential_ref: 'crm', url: 'https://api.example.com/a', method: 'POST' }
    expect(gate('balanced', 'vault_http_request', args, { permissionMode: 'full-access' })).toBe('asks')
  })
})

it('asks before a file outside the assigned folders is changed or deleted', async () => {
  for (const access of ['write', 'delete'] as const) {
    const verdict = await evaluateExternalWriteAccess({
      rawPath: __filename,
      launchDirectory: HOME,
      actsForOwner: true,
      access
    })
    expect(verdict.kind).toMatch(/^ask_/)
  }
})

describe('the superior manager', () => {
  const may = (
    policy: PelagoGovernancePolicy,
    action: PelagoGovernanceAction,
    payload: Record<string, unknown>,
    delegationId: string | null = 'D1'
  ): boolean =>
    managerMayAnswer(
      { action, targetId: 'x', actorBotId: 'mei', delegationId, payloadJson: JSON.stringify(payload) },
      policy
    )
  const look = {
    kind: 'exec_approval',
    externalReadGrant: { kind: 'dir', path: '/other' }
  }
  const borrow = { kind: 'matter_request', requestKind: 'use-tool' }

  it.each(['balanced', 'autonomous'] as const)('answers the named requests inside a task: %s', (policy) => {
    expect(may(policy, 'exec.shell', look)).toBe(true)
    expect(may(policy, 'exec.file_delete', { kind: 'exec_approval', matterScope: 'work' })).toBe(true)
    expect(may(policy, 'approval.matter_request', borrow)).toBe(true)
    expect(may(policy, 'approval.matter_request', { ...borrow, pipelineRunId: 'R1' }, null)).toBe(true)
    // Reserved for the owner, outside a task, and everything that goes out.
    expect(may(policy, 'approval.matter_request', { ...borrow, ownerOnlyApproval: true })).toBe(false)
    expect(may(policy, 'exec.shell', look, null)).toBe(false)
    expect(may(policy, 'exec.mcp_tool', { kind: 'exec_approval', matterScope: 'tool' })).toBe(false)
    expect(may(policy, 'exec.server', { kind: 'exec_approval', matterScope: 'server' })).toBe(false)
  })

  it('answers nothing under "Ask every time"', () => {
    expect(may('approval', 'exec.shell', look)).toBe(false)
    expect(may('approval', 'approval.matter_request', borrow)).toBe(false)
  })
})
