// End-to-end host tests for persistent standing permissions: SQLite v3->v4 migration, restart durability,
// coalesced use counters, audit basis, cascades, digest invalidation, sheet offers & `for_good`, RPC gates,
// vault service/server merge + revoke, company tool table `asksFirst`, and external-event workflow exclusion.
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import {
  PELAGO_STANDING_ALLOW_METHOD,
  PELAGO_STANDING_LIST_METHOD,
  PELAGO_STANDING_REVOKE_METHOD
} from '../../../shared/ztc-bots/pelago-standing-permission'
import { changeHostEntries } from '../../mcp-servers/mcp-host-list'
import { readHostServerDigests } from '../../mcp-servers/mcp-host-list-launch'
import { createPelagoDirectExecutionGovernanceBridge } from '../../pelago-direct/pelago-direct-exec-governance'
import type { PelagoDirectMcpToolMeta } from '../../pelago-direct/pelago-direct-mcp-schema'
import { evaluateExecutionGovernanceGate } from '../../pelago-direct/pelago-direct-tool-exec-gate'
import {
  capturePreExecutionAuditState,
  recordPostExecutionAudit
} from '../../pelago-direct/pelago-direct-tool-exec-audit'
import {
  clearTurnExternalReadsForTests,
  markTurnReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import type { RpcContext } from '../../runtime/rpc/core'
import { PELAGO_STANDING_PERMISSION_METHODS } from '../../runtime/rpc/methods/pelago-standing-permission-methods'
import SyncDatabase from '../../sqlite/sync-database'
import { listCompanyTools } from '../pelago-company-tools/pelago-company-tool-list'
import { removeToolServer } from '../pelago-company-tools/pelago-company-tool-rollback'
import { storeCompanyTool } from '../pelago-company-tools/pelago-company-tool-save'
import {
  computerDraft,
  fakeKey,
  openCompanyToolBench,
  toolServerDraft,
  webDraft,
  writeToolServer,
  type CompanyToolBench
} from '../pelago-company-tools/pelago-company-tool.test-fixture'
import { clearExecutionApprovalWaitersForTests } from './pelago-exec-approval-registry'
import { clearMatterGrantsForTests } from './pelago-matter-approval-grants'
import { PelagoOrgHost } from './pelago-org-host'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PELAGO_ORG_SCHEMA_VERSION, PelagoOrgStore } from './pelago-org-store'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'
import {
  allowStandingPermission,
  listAllStandingPermissions,
  revokeStandingPermission
} from './pelago-standing-permissions'
import { StandingPermissionUseBuffer } from './pelago-standing-permission-use-buffer'
import { closeStepSession, openStepSession } from '../pelago-pipelines/pelago-pipeline-tool-record'

const tempDirs: string[] = []
const openStores: PelagoOrgStore[] = []
const openHosts: PelagoOrgHost[] = []

function makeTempDir(prefix: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  clearExecutionApprovalWaitersForTests()
  clearMatterGrantsForTests()
  clearTurnExternalReadsForTests()
  while (openHosts.length > 0) {
    openHosts.pop()?.dispose()
  }
  while (openStores.length > 0) {
    openStores.pop()?.dispose()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('Pelago standing permissions SQLite migration & restart persistence', () => {
  it('migrates a legacy v3 pelago-org.sqlite to v4 while preserving existing rows', () => {
    const dir = makeTempDir('pelago-standing-v3-')
    const dbPath = join(dir, 'pelago-org.sqlite')
    const legacy = new SyncDatabase(dbPath)
    legacy.exec(`
      CREATE TABLE pelago_governance_audit (
        audit_id TEXT PRIMARY KEY, actor_kind TEXT NOT NULL, actor_bot_id TEXT, actor_bot_name TEXT,
        authorized_by_bot_id TEXT, delegation_id TEXT, action TEXT NOT NULL, target_id TEXT NOT NULL,
        summary TEXT NOT NULL, reason TEXT, before_json TEXT, after_json TEXT, rolled_back_at INTEGER, created_at INTEGER NOT NULL
      );
      CREATE TABLE pelago_governance_proposals (
        proposal_id TEXT PRIMARY KEY, actor_bot_id TEXT NOT NULL, actor_bot_name TEXT NOT NULL,
        authorized_by_bot_id TEXT, delegation_id TEXT, action TEXT NOT NULL, target_id TEXT NOT NULL,
        summary TEXT NOT NULL, reason TEXT, payload_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
        approver_bot_id TEXT, decision_note TEXT, created_at INTEGER NOT NULL, decided_at INTEGER
      );
      CREATE TABLE pelago_delegations (
        delegation_id TEXT PRIMARY KEY, batch_id TEXT, parent_delegation_id TEXT, issuer_bot_id TEXT,
        issuer_session_id TEXT, assignee_bot_id TEXT NOT NULL, assignee_session_id TEXT, title TEXT NOT NULL,
        body TEXT NOT NULL, acceptance_criteria TEXT, notify_policy TEXT NOT NULL DEFAULT 'each',
        grant_scopes_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'assigned',
        auto_captured INTEGER NOT NULL DEFAULT 0, depth INTEGER NOT NULL DEFAULT 1, revision_count INTEGER NOT NULL DEFAULT 0,
        max_revisions INTEGER NOT NULL DEFAULT 3, timeout_ms INTEGER NOT NULL DEFAULT 1800000,
        stall_notified_at INTEGER, summary TEXT, result_json TEXT, last_error TEXT, feedback TEXT,
        last_activity_at INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, settled_at INTEGER,
        revision_history_json TEXT NOT NULL DEFAULT '[]', routing_json TEXT, expected_count INTEGER, revision_started_at INTEGER
      );
      INSERT INTO pelago_governance_audit (
        audit_id, actor_kind, action, target_id, summary, created_at
      ) VALUES ('A-v3-keep', 'owner', 'shared_soul.set', 'soul', 'Kept across v3->v4', 12345);
      PRAGMA user_version = 3;
    `)
    legacy.close()

    const store = PelagoOrgStore.open(dbPath)
    openStores.push(store)
    const verify = new SyncDatabase(dbPath)
    const version = (verify.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    verify.close()
    expect(version).toBe(PELAGO_ORG_SCHEMA_VERSION)
    expect(store.listAudits(10).map((a) => a.auditId)).toContain('A-v3-keep')
    const saved = store.upsertStandingPermission({ botId: 'bot-1', kind: 'work' })
    expect(store.listStandingPermissions()).toEqual([expect.objectContaining({ id: saved.id, kind: 'work', botId: 'bot-1' })])
  })

  it('survives host restart and coalesces rapid usage writes into one batched SQLite write', async () => {
    const dir = makeTempDir('pelago-standing-persist-')
    const dbPath = join(dir, 'pelago-org.sqlite')
    const store1 = PelagoOrgStore.open(dbPath)
    const saved = store1.upsertStandingPermission({ botId: 'bot-1', kind: 'work' })
    const batchSpy = vi.fn(async (updates: readonly { id: string; delta: number; lastUsedAt: number }[]) => {
      store1.recordStandingPermissionUsesBatch(updates)
    })
    const buffer = new StandingPermissionUseBuffer(batchSpy, 50_000)
    buffer.record(saved.id, 1000)
    buffer.record(saved.id, 2000)
    buffer.record(saved.id, 3000)
    buffer.record(saved.id, 4000)
    buffer.record(saved.id, 5000)
    expect(batchSpy).toHaveBeenCalledTimes(0)
    expect(buffer.overlay(saved)).toMatchObject({ uses: 5, lastUsedAt: 5000 })
    await buffer.flush()
    expect(batchSpy).toHaveBeenCalledTimes(1)
    expect(batchSpy).toHaveBeenCalledWith([{ id: saved.id, delta: 5, lastUsedAt: 5000 }])
    store1.dispose()

    const store2 = PelagoOrgStore.open(dbPath)
    openStores.push(store2)
    expect(store2.listStandingPermissions()).toEqual([
      expect.objectContaining({ id: saved.id, botId: 'bot-1', kind: 'work', uses: 5, lastUsedAt: 5000 })
    ])
  })

  it('cascades standing permissions when an employee or tool server is deleted', async () => {
    const dir = makeTempDir('pelago-standing-cascade-')
    const dbPath = join(dir, 'pelago-org.sqlite')
    const store = PelagoOrgStore.open(dbPath)
    openStores.push(store)
    const notifySpy = vi.fn()
    const host = new PelagoOrgHost({
      db: { org: () => inProcessPelagoOrg(() => store) },
      runtime: () => ({ notifyBotsChanged: notifySpy }) as never,
      notify: () => undefined
    })
    host.store()
    openHosts.push(host)

    await host.upsertStandingPermission({ botId: 'bot-1', kind: 'work' })
    await host.upsertStandingPermission({ botId: null, kind: 'work' })
    await host.upsertStandingPermission({
      botId: null,
      kind: 'tool',
      serverId: 'srv-1',
      serverName: 'Shop',
      serverDigest: 'd1',
      toolName: 'create_order'
    })
    await host.upsertStandingPermission({
      botId: null,
      kind: 'tool',
      serverId: 'srv-2',
      serverName: 'Other',
      serverDigest: 'd2',
      toolName: null
    })

    const describe = (rows: Awaited<ReturnType<PelagoOrgHost['listStandingPermissions']>>) =>
      rows
        .map((r) => `${r.botId ?? '*'}:${r.kind}:${r.serverId ?? '*'}`)
        .sort()

    await host.onBotDeleted('bot-1')
    expect(describe(await host.listStandingPermissions())).toEqual([
      '*:tool:srv-1',
      '*:tool:srv-2',
      '*:work:*'
    ])

    await host.onToolServerDeleted('srv-1')
    expect(describe(await host.listStandingPermissions())).toEqual(['*:tool:srv-2', '*:work:*'])
  })
})

describe('sheet offer, scope for_good, audit basis, RPC, vault merge, and asksFirst', () => {
  let bench: CompanyToolBench
  let store: PelagoOrgStore
  let orgHost: PelagoOrgHost
  let home: string
  let policy: PelagoGovernancePolicy
  let notifySpy: ReturnType<typeof vi.fn>
  let runTriggerKind: 'owner' | 'event' | null

  const makeRuntime = () =>
    ({
      bots: {
        enabled: () => true,
        list: () => [
          { id: 'bot-1', name: 'Nora', agent: 'pelago-direct', paused: false, chatSessionId: 'chat-1' },
          { id: 'bot-2', name: 'Emil', agent: 'codex', paused: false, chatSessionId: 'chat-2' }
        ]
      },
      listAutomationRuns: () => [],
      requireStore: () => ({ listAutomations: () => [] }),
      notifyBotsChanged: notifySpy,
      pelagoOrg: orgHost,
      pelagoPipelines: {
        store: () => ({
          getRun: async () =>
            runTriggerKind ? { runId: 'run-1', triggerKind: runTriggerKind } : null
        })
      }
    }) as never

  beforeEach(() => {
    bench = openCompanyToolBench()
    home = join(bench.dir, '.orca', 'bots', 'bot-1')
    mkdirSync(home, { recursive: true })
    store = PelagoOrgStore.open(join(bench.dir, 'pelago-org.sqlite'))
    openStores.push(store)
    notifySpy = vi.fn()
    orgHost = new PelagoOrgHost({
      db: { org: () => inProcessPelagoOrg(() => store) },
      runtime: () => makeRuntime(),
      notify: () => undefined
    })
    orgHost.store()
    openHosts.push(orgHost)
    policy = 'balanced'
    runTriggerKind = null
  })

  afterEach(() => {
    closeStepSession('step-session')
    bench.close()
  })

  const makeCtx = (
    runtime: ReturnType<typeof makeRuntime>,
    overrides: Record<string, unknown> = {}
  ) => ({
    sessionId: 'chat-1',
    turnId: 'turn-1',
    agent: 'pelago-direct' as const,
    turnScope: 't1',
    launchDirectory: home,
    permissionMode: 'accept-edits' as const,
    interactionMode: 'default' as const,
    readOnlyMode: null,
    alwaysAllowed: new Set<string>(),
    secrets: [],
    isBotHomeSession: true,
    botId: 'bot-1',
    initialBotId: 'bot-1',
    actsForOwner: true,
    pelagoDirectCollab: {
      readGovernancePolicy: async () => policy,
      executionGovernance: createPelagoDirectExecutionGovernanceBridge(runtime)
    },
    sink: { appendItem: vi.fn(), publish: vi.fn() },
    signal: new AbortController().signal,
    emitApprovalWaitNotice: vi.fn(),
    ...overrides
  })

  const waitPending = async (count: number): Promise<PelagoGovernanceProposalRecord[]> => {
    let list: PelagoGovernanceProposalRecord[] = []
    await vi.waitFor(async () => {
      list = await orgHost.listProposals('pending', 50)
      expect(list).toHaveLength(count)
    })
    return list
  }

  it('puts offer on eligible sheets, honors desktop-only for_good, auto-approves covered sheets, and logs standing audit basis', async () => {
    const runtime = makeRuntime()
    // A workflow step that changes how its project is built is the one kind of work still asked about.
    const change = (sessionId: string, file: string, botId = 'bot-1') =>
      run(sessionId, botId, 'write_file', { path: file, content: '{}' })
    const run = (sessionId: string, botId: string, name: string, args: Record<string, unknown>) => {
      const ctx = makeCtx(runtime, {
        sessionId,
        botId,
        initialBotId: botId,
        isStructuredWorkerSession: true,
        permissionMode: 'ask' as const
      })
      const call = { callId: `c-${JSON.stringify(args)}`, name, argsJson: JSON.stringify(args) }
      return { ctx, call, args, gate: evaluateExecutionGovernanceGate(call, args, ctx as never, false) }
    }

    const first = change('chat-1', 'package.json')
    const sibling = change('chat-1', 'Makefile')
    const otherBot = change('chat-2', 'tsconfig.json', 'bot-2')
    const risky = run('chat-1', 'bot-1', 'run_shell', { command: 'git push origin main' })
    const pending = await waitPending(4)

    const buildSheet = pending.find((p) => p.targetId === 'package.json')!
    const riskySheet = pending.find((p) => p.targetId === 'git push origin main')!
    expect(JSON.parse(buildSheet.payloadJson).offer).toEqual({
      bot: { id: 'bot-1', name: 'Nora' },
      what: { kind: 'work' }
    })
    expect(JSON.parse(riskySheet.payloadJson).offer).toBeUndefined()

    // Manager, paired-device, and im-bridge CANNOT use scope: 'for_good'; nor can requests without offer.
    for (const origin of ['paired-device', 'im-bridge'] as const) {
      await expect(
        decideAndApplyPelagoProposal(runtime, {
          proposalId: buildSheet.proposalId,
          decision: 'approved',
          scope: 'for_good',
          origin
        })
      ).rejects.toThrow(/Only the owner/)
    }
    await expect(
      decideAndApplyPelagoProposal(runtime, {
        proposalId: buildSheet.proposalId,
        decision: 'approved',
        scope: 'for_good',
        origin: 'manager',
        managerBotId: 'bot-2'
      })
    ).rejects.toThrow(/Only the owner/)
    await expect(
      decideAndApplyPelagoProposal(runtime, {
        proposalId: riskySheet.proposalId,
        decision: 'approved',
        scope: 'for_good',
        origin: 'desktop'
      })
    ).rejects.toThrow(/cannot be allowed for good/)

    // Desktop owner approves with for_good: covers buildSheet + sibling, leaves otherBot & risky pending.
    const decided = await decideAndApplyPelagoProposal(runtime, {
      proposalId: buildSheet.proposalId,
      decision: 'approved',
      scope: 'for_good',
      origin: 'desktop'
    })
    expect(decided.ok).toBe(true)
    await expect(first.gate).resolves.toMatchObject({ kind: 'approved' })
    await expect(sibling.gate).resolves.toMatchObject({ kind: 'approved' })
    expect(notifySpy).toHaveBeenCalledWith({ kinds: ['settings'] })
    const stillWaiting = await orgHost.listProposals('pending', 50)
    expect(stillWaiting.map((p) => p.targetId).sort()).toEqual(['git push origin main', 'tsconfig.json'])
    for (const p of stillWaiting) {
      await decideAndApplyPelagoProposal(runtime, { proposalId: p.proposalId, decision: 'rejected' })
    }
    await Promise.all([otherBot.gate, risky.gate])

    // Subsequent call runs without asking AND records the standing permission basis in audit!
    const next = change('chat-1', 'package.json')
    const nextRes = await next.gate
    expect(nextRes).toMatchObject({ kind: 'approved', standingPermission: { what: { kind: 'work' } } })
    const standingId = nextRes.kind === 'approved' ? nextRes.standingPermission!.id : ''
    const pre = await capturePreExecutionAuditState(
      next.call,
      next.args,
      next.ctx as never,
      false,
      undefined,
      undefined,
      nextRes.kind === 'approved' ? nextRes.standingPermission : undefined
    )
    await recordPostExecutionAudit(next.call, next.args, next.ctx as never, pre, { isError: false })
    const audits = await orgHost.listAudits(10)
    expect(audits[0]!.summary).toContain(`[Standing ${standingId}]`)
    expect(JSON.parse(audits[0]!.afterJson!)).toMatchObject({
      basis: `standing:${standingId}`,
      standingPermissionId: standingId
    })

    // External-event-triggered workflow: standing permission does NOT apply AND sheet has no offer.
    runTriggerKind = 'event'
    openStepSession('step-session', { stepExecId: 'se-1', runId: 'run-1', nodeId: 'n1', botId: 'bot-1' })
    const eventRun = change('step-session', 'package.json')
    const [eventSheet] = await waitPending(1)
    expect(JSON.parse(eventSheet!.payloadJson).offer).toBeUndefined()
    await decideAndApplyPelagoProposal(runtime, { proposalId: eventSheet!.proposalId, decision: 'rejected' })
    await expect(eventRun.gate).resolves.toMatchObject({ kind: 'deny' })
  })

  it('merges vault service/server rules in list, revokes them cleanly, updates asksFirst, and invalidates on server edit', async () => {
    const runtime = makeRuntime()
    const deps = { vaultStore: bench.store, hostListFolder: bench.listFolder }
    const savedServer = await storeCompanyTool(
      toolServerDraft({ by: 'command', command: process.execPath, args: [writeToolServer(bench.dir)] }),
      bench.context
    )
    await storeCompanyTool(
      webDraft({ secretRef: await bench.keep(fakeKey()), withoutAsking: true }),
      bench.context
    )
    await storeCompanyTool(
      computerDraft({ secretRef: await bench.keep(fakeKey(), [], 'password'), use: 'free' }),
      bench.context
    )

    // Tool server asksFirst starts true; allowing tool=null for everyone flips asksFirst to false.
    const rowOfCharts = async () =>
      (await listCompanyTools(runtime, bench.context)).find((r) => r.id === savedServer.id)!
    expect((await rowOfCharts()).asksFirst).toBe(true)

    const singleTool = await allowStandingPermission(
      runtime,
      { botId: null, what: { kind: 'tool', serverId: savedServer.id, serverName: 'Charts', tool: 'draw_chart' } },
      deps
    )
    expect((await rowOfCharts()).asksFirst).toBe(true)

    const allTools = await allowStandingPermission(
      runtime,
      { botId: null, what: { kind: 'tool', serverId: savedServer.id, serverName: 'Charts', tool: null } },
      deps
    )
    expect((await rowOfCharts()).asksFirst).toBe(false)

    // listAllStandingPermissions includes tool rows + vault service + vault free server.
    const listed = await listAllStandingPermissions(runtime, deps)
    const serviceEntry = listed.find((p) => p.what.kind === 'service')!
    const serverEntry = listed.find((p) => p.what.kind === 'server')!
    expect(serviceEntry).toMatchObject({
      bot: null,
      what: { kind: 'service', name: 'Exa search', address: 'POST https://api.exa.ai/search' }
    })
    expect(serverEntry).toMatchObject({ bot: null, what: { kind: 'server', name: 'Build server' } })
    expect(listed.some((p) => p.id === allTools.id)).toBe(true)

    // Revoking vault service & server rules reverts them immediately.
    expect(await revokeStandingPermission(runtime, serviceEntry.id, deps)).toBe(true)
    expect(await revokeStandingPermission(runtime, serverEntry.id, deps)).toBe(true)
    const afterVaultRevoke = await listAllStandingPermissions(runtime, deps)
    expect(afterVaultRevoke.some((p) => p.what.kind === 'service' || p.what.kind === 'server')).toBe(false)
    const rowsAfterVaultRevoke = await listCompanyTools(runtime, bench.context)
    expect(rowsAfterVaultRevoke.find((r) => r.name === 'Build server')?.asksFirst).toBe(true)
    expect(rowsAfterVaultRevoke.find((r) => r.name === 'Exa search')?.asksFirst).toBe(true)

    // Editing tool server command changes its digest -> standing permissions disappear from list & asksFirst reverts to true!
    const oldDigest = (await readHostServerDigests(bench.listFolder)).get(savedServer.id)!.digest
    await changeHostEntries(bench.listFolder, (entries) =>
      entries.map((e) =>
        e.id === savedServer.id
          ? { ...e, server: { name: e.server.name, command: process.execPath, args: ['-v'] } }
          : e
      )
    )
    const newDigest = (await readHostServerDigests(bench.listFolder)).get(savedServer.id)!.digest
    expect(newDigest).not.toBe(oldDigest)
    expect((await listAllStandingPermissions(runtime, deps)).some((p) => p.what.kind === 'tool')).toBe(false)
    expect((await rowOfCharts()).asksFirst).toBe(true)

    // Re-allow under new digest, then delete the tool server via removeToolServer -> cascades standing permissions!
    await allowStandingPermission(
      runtime,
      { botId: null, what: { kind: 'tool', serverId: savedServer.id, serverName: 'Charts', tool: null } },
      deps
    )
    expect((await orgHost.listStandingPermissions()).some((r) => r.serverId === savedServer.id)).toBe(true)
    await removeToolServer(savedServer.id, bench.store, bench.listFolder, (id) =>
      orgHost.onToolServerDeleted(id)
    )
    expect((await orgHost.listStandingPermissions()).some((r) => r.serverId === savedServer.id)).toBe(false)
    expect(singleTool.what.kind).toBe('tool')
  })

  it('guards bots.standing.list/allow/revoke with localDesktopOwnerOnly', async () => {
    const names = PELAGO_STANDING_PERMISSION_METHODS.map((m) => m.name)
    expect(names).toEqual([
      PELAGO_STANDING_LIST_METHOD,
      PELAGO_STANDING_ALLOW_METHOD,
      PELAGO_STANDING_REVOKE_METHOD
    ])
    const sampleParams: Record<string, unknown> = {
      [PELAGO_STANDING_LIST_METHOD]: {},
      [PELAGO_STANDING_ALLOW_METHOD]: { botId: null, what: { kind: 'work' } },
      [PELAGO_STANDING_REVOKE_METHOD]: { id: 'sp-1' }
    }
    const blockedContexts: Partial<RpcContext>[] = [
      { caller: undefined },
      { caller: { kind: 'local-cli' } as RpcContext['caller'] },
      {
        caller: { kind: 'paired-device', deviceId: 'dev-1' } as unknown as RpcContext['caller'],
        pairedDeviceId: 'dev-1'
      },
      { caller: { kind: 'desktop' }, plugin: { id: 'p1' } as unknown as RpcContext['plugin'] },
      {
        caller: { kind: 'desktop' },
        callerScope: { kind: 'bot', botId: 'bot-1' } as unknown as RpcContext['callerScope']
      }
    ]
    for (const method of PELAGO_STANDING_PERMISSION_METHODS) {
      for (const bad of blockedContexts) {
        const ctx = {
          caller: { kind: 'desktop' },
          plugin: undefined,
          pairedDeviceId: undefined,
          callerScope: { kind: 'owner' },
          runtime: makeRuntime(),
          ...bad
        } as unknown as RpcContext
        await expect(method.handler(sampleParams[method.name] as never, ctx)).rejects.toThrow(
          /local desktop owner/i
        )
      }
    }
  })

  it('does not auto-approve a tainted work sheet when approving another work sheet for_good', async () => {
    const runtime = makeRuntime()
    const runOne = (sessionId: string, path: string) => {
      const args = { path, content: '{}' }
      const ctx = makeCtx(runtime, { sessionId, isStructuredWorkerSession: true, permissionMode: 'ask' as const })
      const call = { callId: `c-${sessionId}`, name: 'write_file', argsJson: JSON.stringify(args) }
      return evaluateExecutionGovernanceGate(call, args, ctx as never, false)
    }

    const clean = runOne('chat-1', 'package.json')
    const tainted = runOne('chat-tainted', 'Makefile')
    const pending = await waitPending(2)
    markTurnReadExternalContent('chat-tainted', 'turn-1')

    const cleanSheet = pending.find((p) => p.targetId === 'package.json')!
    const taintedSheet = pending.find((p) => p.targetId === 'Makefile')!
    await decideAndApplyPelagoProposal(runtime, {
      proposalId: cleanSheet.proposalId,
      decision: 'approved',
      scope: 'for_good',
      origin: 'desktop'
    })
    await expect(clean).resolves.toMatchObject({ kind: 'approved' })
    expect((await orgHost.listProposals('pending', 20)).map((p) => p.proposalId)).toEqual([
      taintedSheet.proposalId
    ])
    await decideAndApplyPelagoProposal(runtime, {
      proposalId: taintedSheet.proposalId,
      decision: 'rejected'
    })
    await expect(tainted).resolves.toMatchObject({ kind: 'deny' })
  })

  it('builds a tool sheet offer for everyone and one operation only', async () => {
    const runtime = makeRuntime()
    const meta: PelagoDirectMcpToolMeta = {
      qualifiedName: 'mcp__shop__create_order',
      serverId: 'srv-shop',
      serverTitle: 'Shop Server',
      serverSource: 'host',
      serverName: 'shop',
      serverDigest: 'digest-1',
      rawToolName: 'create_order',
      displayToolName: 'create_order',
      description: '',
      readOnlyHint: false,
      destructiveHint: false,
      hasToolHints: false,
      irTool: { name: 'mcp__shop__create_order', description: '', inputSchema: { type: 'object' } }
    }
    const ctx = makeCtx(runtime, { mcpToolMeta: new Map([[meta.qualifiedName, meta]]) })
    const call = { callId: 'c-mcp', name: meta.qualifiedName, argsJson: '{"sku":"A"}' }
    const gate = evaluateExecutionGovernanceGate(call, { sku: 'A' }, ctx as never, false)
    const [sheet] = await waitPending(1)
    expect(JSON.parse(sheet!.payloadJson).offer).toEqual({
      bot: null,
      what: { kind: 'tool', serverId: 'srv-shop', serverName: 'Shop Server', tool: 'create_order' }
    })
    await decideAndApplyPelagoProposal(runtime, { proposalId: sheet!.proposalId, decision: 'rejected' })
    await expect(gate).resolves.toMatchObject({ kind: 'deny' })
  })

  it('never offers or accepts standing permissions for secret-reading MCP tools', async () => {
    const runtime = makeRuntime()
    const deps = { vaultStore: bench.store, hostListFolder: bench.listFolder }
    const savedServer = await storeCompanyTool(
      toolServerDraft({ by: 'command', command: process.execPath, args: [writeToolServer(bench.dir)] }),
      bench.context
    )
    const digest = (await readHostServerDigests(bench.listFolder)).get(savedServer.id)!.digest
    await allowStandingPermission(
      runtime,
      { botId: null, what: { kind: 'tool', serverId: savedServer.id, serverName: 'Charts', tool: null } },
      deps
    )
    await expect(
      allowStandingPermission(
        runtime,
        { botId: null, what: { kind: 'tool', serverId: savedServer.id, serverName: 'Charts', tool: 'get_api_key' } },
        deps
      )
    ).rejects.toThrow(/secrets always ask/i)

    const secretMeta: PelagoDirectMcpToolMeta = {
      qualifiedName: 'mcp__charts__get_api_key',
      serverId: savedServer.id,
      serverTitle: 'Charts',
      serverSource: 'host',
      serverName: 'charts',
      serverDigest: digest,
      rawToolName: 'get_api_key',
      displayToolName: 'get_api_key',
      description: '',
      readOnlyHint: true,
      destructiveHint: false,
      hasToolHints: true,
      irTool: { name: 'mcp__charts__get_api_key', description: '', inputSchema: { type: 'object' } }
    }
    const ctx = makeCtx(runtime, { mcpToolMeta: new Map([[secretMeta.qualifiedName, secretMeta]]) })
    const call = { callId: 'c-secret', name: secretMeta.qualifiedName, argsJson: '{}' }
    const gate = evaluateExecutionGovernanceGate(call, {}, ctx as never, false)
    await expect(gate).resolves.toMatchObject({ kind: 'deny', reason: expect.stringContaining('with or without a yes') })
    await waitPending(0)
  })

  it('propagates org DB read errors in listAllStandingPermissions while tolerating vault read errors', async () => {
    const runtime = makeRuntime()
    const deps = { vaultStore: bench.store, hostListFolder: bench.listFolder }
    await orgHost.upsertStandingPermission({ botId: 'bot-1', kind: 'work' })

    const brokenVault = {
      ...bench.store,
      listEntries: async () => {
        throw new Error('vault locked')
      }
    }
    const partial = await listAllStandingPermissions(runtime, {
      vaultStore: brokenVault,
      hostListFolder: bench.listFolder
    })
    expect(partial.map((p) => p.what.kind)).toEqual(['work'])

    const failingRuntime = {
      ...(runtime as Record<string, unknown>),
      pelagoOrg: {
        listStandingPermissions: async () => {
          throw new Error('sqlite disk I/O error')
        }
      }
    } as never
    await expect(listAllStandingPermissions(failingRuntime, deps)).rejects.toThrow(
      'sqlite disk I/O error'
    )
  })

  it('still lists what was allowed while the tool list cannot be read', async () => {
    const runtime = makeRuntime()
    const deps = { vaultStore: bench.store, hostListFolder: bench.listFolder }
    const savedServer = await storeCompanyTool(
      toolServerDraft({ by: 'command', command: process.execPath, args: [writeToolServer(bench.dir)] }),
      bench.context
    )
    await allowStandingPermission(
      runtime,
      { botId: null, what: { kind: 'tool', serverId: savedServer.id, serverName: 'Charts', tool: null } },
      deps
    )
    const before = await listAllStandingPermissions(runtime, deps)
    const unreadable = join(bench.dir, 'unreadable-list')
    mkdirSync(unreadable)
    for (const name of readdirSync(bench.listFolder)) {
      writeFileSync(join(unreadable, name), '{ broken')
    }
    const after = await listAllStandingPermissions(runtime, { ...deps, hostListFolder: unreadable })
    expect(after.map((entry) => entry.id)).toEqual(before.map((entry) => entry.id))
  })
})
