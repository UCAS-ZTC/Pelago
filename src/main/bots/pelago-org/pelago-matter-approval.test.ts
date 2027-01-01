// One approval for a whole matter: the real execution gate, bridge and decision path over an in-memory company.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  truncateSync
} from 'node:fs'
import { BLOB_SNAPSHOT_MAX_BYTES } from './pelago-exec-snapshot-blobs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoGovernancePolicy } from '../../../shared/ztc-bots/pelago-org-schema'
import { createPelagoDirectExecutionGovernanceBridge } from '../../pelago-direct/pelago-direct-exec-governance'
import { computeHashlineHash } from '../../pelago-direct/pelago-direct-hashline'
import { dispatchDirectToolCall } from '../../pelago-direct/pelago-direct-tool-dispatch'
import { evaluateExecutionGovernanceGate } from '../../pelago-direct/pelago-direct-tool-exec-gate'
import { recordChildDepth } from '../pelago-model-routing/pelago-model-subrun-slots'
import { clearExecutionApprovalWaitersForTests } from './pelago-exec-approval-registry'
import {
  CHAT_GRANT_TTL_MS,
  clearMatterGrantsForTests,
  findMatterGrant,
  recordMatterGrant,
  TASK_GRANT_TTL_MS
} from './pelago-matter-approval-grants'
import { decideAndApplyPelagoProposal } from './pelago-proposal-decision'
import type { ProposalDecisionExtra } from './pelago-proposal-queries'

type Delegation = {
  delegationId: string
  parentDelegationId: string | null
  status: string
  title: string
}

let root = ''
let home = ''
let policy: PelagoGovernancePolicy = 'balanced'
let paused = false
let proposals: PelagoGovernanceProposalRecord[] = []
let audits: Record<string, unknown>[] = []
let delegations: Record<string, Delegation> = {}
let sessionTask: Record<string, string> = {}
let beforeCreate: (() => void) | null = null
let waitsFor: string | null = null

const pending = () => proposals.filter((p) => p.status === 'pending')
const settle = (
  id: string,
  status: 'approved' | 'rejected' | 'pending',
  note: string | null,
  extra?: ProposalDecisionExtra
) => {
  const row = proposals.find((p) => p.proposalId === id)
  if (row) {
    Object.assign(row, { status, decisionNote: note, ...extra })
  }
  return row ?? null
}

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the gate and decision path use only these members.
const runtime = {
  bots: {
    enabled: () => true,
    list: () => [
      { id: 'writer', name: 'Writer', paused },
      { id: 'lead', name: 'Lead', paused: false }
    ]
  },
  pelagoOrg: {
    findActiveDelegationForSession: async (sessionId: string) =>
      delegations[sessionTask[sessionId] ?? ''] ?? null,
    store: () => ({ getDelegation: async (id: string) => delegations[id] ?? null }),
    createProposal: async (input: Record<string, unknown>) => {
      beforeCreate?.()
      const row = {
        ...input,
        approverBotId: waitsFor,
        status: 'pending',
        decisionNote: null,
        decidedAt: null,
        createdAt: 1
      }
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: input carries the remaining record fields.
      proposals.push(row as never)
      return row
    },
    getProposal: async (id: string) => proposals.find((p) => p.proposalId === id) ?? null,
    decideProposal: async (
      id: string,
      status: 'approved' | 'rejected',
      note: string | null,
      options?: { extra?: ProposalDecisionExtra }
    ) => settle(id, status, note, options?.extra),
    revertProposalToPending: async (id: string) => settle(id, 'pending', null),
    notifyProposalDecided: () => undefined,
    recordAudit: async (input: Record<string, unknown>) => void audits.push(input)
  }
} as never

const bridge = createPelagoDirectExecutionGovernanceBridge(runtime)

function contextFor(sessionId: string, botId = 'writer') {
  return {
    sessionId,
    agent: 'pelago-direct' as const,
    turnScope: 't1',
    launchDirectory: home,
    permissionMode: 'accept-edits' as const,
    interactionMode: 'default' as const,
    readOnlyMode: null,
    alwaysAllowed: new Set<string>(),
    secrets: [],
    isBotHomeSession: true,
    botId,
    initialBotId: botId,
    actsForOwner: true,
    pelagoDirectCollab: { readGovernancePolicy: async () => policy, executionGovernance: bridge },
    sink: { appendItem: vi.fn(), publish: vi.fn() },
    signal: new AbortController().signal,
    emitApprovalWaitNotice: vi.fn()
  }
}

function run(sessionId: string, command: string, botId = 'writer') {
  const args = { command }
  const ctx = { ...contextFor(sessionId, botId), isStructuredWorkerSession: true, permissionMode: 'ask' as const }
  const call = { callId: 'c', name: 'run_shell', argsJson: JSON.stringify(args) }
  return { ctx, gate: evaluateExecutionGovernanceGate(call, args, ctx as never, false) }
}

async function nextPending(count = 1): Promise<PelagoGovernanceProposalRecord> {
  await vi.waitFor(() => expect(pending()).toHaveLength(count))
  return pending()[0]!
}

const approve = (proposalId: string, scope?: 'once' | 'matter') =>
  decideAndApplyPelagoProposal(runtime, { proposalId, decision: 'approved', scope })

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-matter-')))
  home = join(root, '.orca', 'bots', 'writer')
  mkdirSync(home, { recursive: true })
  policy = 'balanced'
  paused = false
  proposals = []
  audits = []
  delegations = {
    'D-root': {
      delegationId: 'D-root',
      parentDelegationId: null,
      status: 'in_progress',
      title: 'Publish the site'
    },
    'D-child': {
      delegationId: 'D-child',
      parentDelegationId: 'D-root',
      status: 'in_progress',
      title: 'Write the page'
    },
    'D-other': {
      delegationId: 'D-other',
      parentDelegationId: null,
      status: 'in_progress',
      title: 'Other'
    }
  }
  beforeCreate = null
  waitsFor = null
  sessionTask = { lead: 'D-root', writer: 'D-child', other: 'D-other' }
})

afterEach(() => {
  clearExecutionApprovalWaitersForTests()
  clearMatterGrantsForTests()
  rmSync(root, { recursive: true, force: true })
})

/** Something the owner decides, and one yes for the same address covers. */
const post = (page: string): string => `curl -X POST https://api.example.com/${page}`
const POST_SCOPE = 'outward:domain:send:api.example.com'

describe('approving a whole matter', () => {
  it('lets everyone on the task go on, and keeps asking for other tasks and for risky commands', async () => {
    const first = run('writer', post('build'))
    const asked = await nextPending()
    expect(JSON.parse(asked.payloadJson).matterScope).toBe('outward')
    expect((await approve(asked.proposalId, 'matter')).ok).toBe(true)
    await expect(first.gate).resolves.toMatchObject({ kind: 'approved' })

    for (const again of [run('writer', post('make')), run('lead', post('test'), 'lead')]) {
      await expect(again.gate).resolves.toMatchObject({
        kind: 'approved',
        approvedProposalId: asked.proposalId
      })
      expect(again.ctx.emitApprovalWaitNotice).not.toHaveBeenCalled()
    }
    expect(proposals).toHaveLength(1)

    void run('other', post('test')).gate
    await nextPending(1)
    void run('writer', 'git push origin main').gate
    await nextPending(2)
    expect(JSON.parse(pending()[1]!.payloadJson).matterScope).toBe('outward')
    void run('writer', 'git push --force origin main').gate
    await nextPending(3)
    expect(JSON.parse(pending()[2]!.payloadJson).matterScope).toBeUndefined()
  })

  it('covers a sub-agent of the one who asked, and nobody else\u2019s', async () => {
    recordChildDepth('helper', 1, 'writer')
    recordChildDepth('helper-of-helper', 2, 'helper')
    recordChildDepth('stranger', 1, 'other')
    const first = run('writer', post('build'))
    const asked = await nextPending()
    expect(JSON.parse(asked.payloadJson)).not.toHaveProperty('mainSessionId')
    await approve(asked.proposalId, 'matter')
    await first.gate
    for (const session of ['helper', 'helper-of-helper']) {
      await expect(run(session, post('test')).gate).resolves.toMatchObject({
        kind: 'approved',
        approvedProposalId: asked.proposalId
      })
    }
    void run('helper', 'git push origin main').gate
    expect(JSON.parse((await nextPending(1)).payloadJson)).toMatchObject({
      sessionId: 'helper',
      mainSessionId: 'writer'
    })
    void run('stranger', post('test')).gate
    await nextPending(2)
  })

  it('answers the requests of the same matter that are already waiting', async () => {
    const waiting = [run('writer', post('a')), run('lead', post('b'), 'lead')]
    const risky = run('writer', 'rm -rf out')
    await nextPending(3)
    const first = proposals.find((p) => p.targetId === post('a'))!
    await approve(first.proposalId, 'matter')
    for (const { gate } of waiting) {
      await expect(gate).resolves.toMatchObject({ kind: 'approved' })
    }
    expect(pending().map((p) => p.targetId)).toEqual(['rm -rf out'])
    await decideAndApplyPelagoProposal(runtime, {
      proposalId: pending()[0]!.proposalId,
      decision: 'rejected'
    })
    await expect(risky.gate).resolves.toMatchObject({ kind: 'deny' })
  })

  it('lets a manager approve one employee\u2019s whole task, but not the larger one', async () => {
    const first = run('writer', post('build'))
    const asked = await nextPending()
    asked.approverBotId = 'lead'
    const answer = { proposalId: asked.proposalId, decision: 'approved' as const, scope: 'matter' as const }
    await expect(
      decideAndApplyPelagoProposal(runtime, { ...answer, origin: 'manager', managerBotId: 'other' })
    ).rejects.toThrow(/does not wait for this manager/)
    await decideAndApplyPelagoProposal(runtime, { ...answer, origin: 'manager', managerBotId: 'lead' })
    await expect(first.gate).resolves.toMatchObject({ kind: 'approved' })
    await expect(run('writer', post('test')).gate).resolves.toMatchObject({ kind: 'approved' })
    expect(proposals).toHaveLength(1)
    void run('lead', post('test'), 'lead').gate
    await nextPending()
    expect(proposals).toHaveLength(2)
  })

  it('does not carry a manager\u2019s approval of one task on to what was handed on from it', async () => {
    const first = run('lead', post('build'), 'lead')
    const asked = await nextPending()
    asked.approverBotId = 'chief'
    await decideAndApplyPelagoProposal(runtime, {
      proposalId: asked.proposalId,
      decision: 'approved',
      scope: 'matter',
      origin: 'manager',
      managerBotId: 'chief'
    })
    await expect(first.gate).resolves.toMatchObject({ kind: 'approved' })
    await expect(run('lead', post('test'), 'lead').gate).resolves.toMatchObject({ kind: 'approved' })
    void run('writer', post('test')).gate
    expect((await nextPending()).actorBotId).toBe('writer')
  })

  it('records a request a manager\u2019s approval covers late as theirs, not as the owner\u2019s', async () => {
    waitsFor = 'lead'
    const first = run('writer', post('build'))
    const { proposalId } = await nextPending()
    await decideAndApplyPelagoProposal(runtime, {
      proposalId,
      decision: 'approved',
      origin: 'manager',
      managerBotId: 'lead'
    })
    await first.gate
    beforeCreate = () =>
      recordMatterGrant({ matterKey: 'own:D-child', scopeKey: POST_SCOPE, governancePolicy: 'balanced' }, proposalId)
    await expect(run('writer', post('test')).gate).resolves.toMatchObject({ kind: 'approved' })
    expect(proposals[1]).toMatchObject({
      status: 'approved',
      approverBotId: 'lead',
      decisionNote: `Covered by ${proposalId}`
    })
  })

  it('answers a request that was still being written when the owner approved the matter', async () => {
    beforeCreate = () =>
      recordMatterGrant({ matterKey: 'task:D-root', scopeKey: POST_SCOPE, governancePolicy: 'balanced' }, 'P-1')
    await expect(run('writer', post('test')).gate).resolves.toMatchObject({ kind: 'approved' })
    expect(proposals.map((p) => [p.status, p.decisionNote])).toEqual([['approved', 'Covered by P-1']])
  })

  it('names the larger task an approval covers', async () => {
    void run('writer', post('test')).gate
    void run('lead', post('test'), 'lead').gate
    await nextPending(2)
    const titles = Object.fromEntries(
      pending().map((p) => [p.actorBotId, JSON.parse(p.payloadJson).matterTaskTitle])
    )
    expect(titles).toEqual({ writer: 'Publish the site', lead: undefined })
  })

  it('stores a long command whole, and lets no other request pass with it', async () => {
    policy = 'approval'
    const command = `node build.mjs ${'--page intro '.repeat(300)}--last`
    void run('writer', command).gate
    const payload = JSON.parse((await nextPending()).payloadJson)
    expect(payload.command).toBe(command)
    expect(payload.matterScope).toBeUndefined()
  })

  it.each([
    ['cat ../lead/notes.md', undefined],
    ['type ENV~1', undefined],
    ['npm test', '.orca']
  ])('hands back %s in folder %s although the matter is approved', async (command, cwd) => {
    recordMatterGrant({ matterKey: 'task:D-root', scopeKey: 'work', governancePolicy: 'balanced' }, 'P-1')
    mkdirSync(join(home, '.orca'), { recursive: true })
    const args = { command, ...(cwd ? { cwd } : {}) }
    const call = { callId: 'c', name: 'run_shell', argsJson: JSON.stringify(args) }
    await expect(
      evaluateExecutionGovernanceGate(call, args, contextFor('writer') as never, false)
    ).resolves.toMatchObject({ kind: 'deny', reason: expect.stringContaining('your owner was not asked') })
    expect(proposals).toHaveLength(0)
  })

  it('refuses a folder outside the workspace before asking the owner', async () => {
    const args = { command: 'npm test', cwd: root }
    const call = { callId: 'c', name: 'run_shell', argsJson: JSON.stringify(args) }
    await expect(
      evaluateExecutionGovernanceGate(call, args, contextFor('writer') as never, false)
    ).resolves.toMatchObject({ kind: 'deny', reason: expect.stringContaining('escapes workspace') })
    expect(proposals).toHaveLength(0)
  })

  it('covers one request only when the owner approves just once', async () => {
    const first = run('writer', post('build'))
    await approve((await nextPending()).proposalId)
    await first.gate
    void run('writer', post('build')).gate
    await nextPending()
    expect(proposals).toHaveLength(2)
  })

  it('ends with the task, with a new governance mode, and with time', async () => {
    const matter = { matterKey: 'task:D-root', scopeKey: POST_SCOPE, governancePolicy: 'balanced' as const }
    recordMatterGrant(matter, 'P-1')
    delegations['D-root']!.status = 'accepted'
    void run('writer', post('test')).gate
    await nextPending()
    delegations['D-root']!.status = 'in_progress'

    expect(findMatterGrant({ ...matter, governancePolicy: 'approval' })).toBeNull()
    expect(findMatterGrant(matter)).toBeNull()

    recordMatterGrant(matter, 'P-2', 0)
    expect(findMatterGrant(matter, TASK_GRANT_TTL_MS - 1)).toBe('P-2')
    expect(findMatterGrant(matter, TASK_GRANT_TTL_MS)).toBeNull()
    const chat = { ...matter, matterKey: 'chat:s' }
    recordMatterGrant(chat, 'P-3', 0)
    expect(findMatterGrant(chat, CHAT_GRANT_TTL_MS)).toBeNull()
  })

  it('does not let a paused employee use an earlier approval', async () => {
    recordMatterGrant({ matterKey: 'task:D-root', scopeKey: POST_SCOPE, governancePolicy: 'balanced' }, 'P-1')
    paused = true
    await expect(run('writer', post('test')).gate).resolves.toMatchObject({ kind: 'deny' })
  })

  it('refuses a whole-matter answer from a phone or for a request that stands alone', async () => {
    void run('writer', 'git push --force').gate
    const alone = await nextPending()
    await expect(approve(alone.proposalId, 'matter')).rejects.toThrow(/only be approved on its own/)
    await expect(
      decideAndApplyPelagoProposal(runtime, {
        proposalId: alone.proposalId,
        decision: 'approved',
        scope: 'matter',
        origin: 'paired-device'
      })
    ).rejects.toThrow(/desktop host/)
    expect(pending()).toHaveLength(1)
  })
})

describe('reading a protected file', () => {
  const read = (path: string) => {
    const args = { path }
    const call = { callId: 'c', name: 'read_file', argsJson: JSON.stringify(args) }
    return evaluateExecutionGovernanceGate(call, args, contextFor('writer') as never, false)
  }

  it('asks nobody about it, nor when the read would fail anyway', async () => {
    const other = join(root, '.orca', 'bots', 'peer')
    mkdirSync(other, { recursive: true })
    writeFileSync(join(other, 'sum.md'), '5050')
    await expect(read(join(other, 'sum.md'))).resolves.toMatchObject({
      kind: 'deny',
      reason: expect.stringContaining('escapes workspace')
    })
    await expect(read('.env')).resolves.toMatchObject({
      kind: 'deny',
      reason: expect.stringContaining('There is no file')
    })
    expect(proposals).toHaveLength(0)

    writeFileSync(join(home, '.env'), 'A=1')
    await expect(read('.env')).resolves.toMatchObject({
      kind: 'deny',
      reason: expect.stringContaining('with or without a yes')
    })
    expect(proposals).toHaveLength(0)
  })
})

describe('reading a text file', () => {
  it('gives its length, so nobody needs a command to count it', async () => {
    writeFileSync(join(home, 'note.md'), '# \u7ad9\u4f1a\n\u6bcf\u5929 10 \u5206\u949f\n')
    const read = (args: object) =>
      dispatchDirectToolCall(
        { callId: 'c', name: 'read_file', argsJson: JSON.stringify({ path: 'note.md', ...args }) },
        contextFor('writer') as never
      ).then((res) => JSON.stringify(res))
    expect(await read({})).toContain(
      '9 characters without spaces, 6 of them Chinese; without heading lines: 6 characters without spaces, 4 of them Chinese'
    )
    expect(await read({ start_line: 2 })).not.toContain('characters without spaces')
  })
})

describe('deleting files', () => {
  const remove = (path: string) =>
    dispatchDirectToolCall(
      { callId: 'c', name: 'delete_file', argsJson: JSON.stringify({ path }) },
      contextFor('writer') as never
    )

  it('runs without asking for an ordinary own file, and saves what is needed to undo it', async () => {
    writeFileSync(join(home, 'plan.txt'), 'plan')
    await expect(remove('plan.txt')).resolves.toMatchObject({ kind: 'result' })
    expect(existsSync(join(home, 'plan.txt'))).toBe(false)
    expect(proposals).toHaveLength(0)
    expect(audits).toHaveLength(1)
    expect(JSON.parse(String(audits[0]!.beforeJson)).blobId).toBeTruthy()
  })

  it('asks before deleting SOUL.md, and never deletes .env', async () => {
    writeFileSync(join(home, 'SOUL.md'), 'x')
    writeFileSync(join(home, '.env'), 'x')
    await expect(remove('.env')).resolves.toSatisfy((outcome) => JSON.stringify(outcome).includes('with or without a yes'))
    expect(proposals).toHaveLength(0)
    void remove('SOUL.md')
    const asked = await nextPending()
    expect(JSON.parse(asked.payloadJson).matterScope).toBeUndefined()
    expect(existsSync(join(home, 'SOUL.md')) && existsSync(join(home, '.env'))).toBe(true)
  })

  it('refuses to change .env by its short name', async ({ skip }) => {
    writeFileSync(join(home, '.env'), 'A=1')
    if (process.platform !== 'win32') {
      symlinkSync(join(home, '.env'), join(home, 'ENV~1'))
    }
    // Windows can be set up without short names.
    skip(!existsSync(join(home, 'ENV~1')))
    const write = { path: 'ENV~1', content: 'A=2' }
    await expect(
      dispatchDirectToolCall(
        { callId: 'c', name: 'write_file', argsJson: JSON.stringify(write) },
        contextFor('writer') as never
      )
    ).resolves.toSatisfy((outcome) => JSON.stringify(outcome).includes('Use the full name'))
    await expect(remove('ENV~1')).resolves.toSatisfy((outcome) =>
      JSON.stringify(outcome).includes('Use the full name')
    )
    expect(proposals).toHaveLength(0)
    expect(readFileSync(join(home, '.env'), 'utf8')).toBe('A=1')
  })

  it('does not show a protected file when an edit misses its place', async () => {
    const lines = ['TOKEN=abc123', 'B=2', '']
    writeFileSync(join(home, '.env'), lines.join('\n'))
    const used = lines.map((line) => computeHashlineHash(line))
    const stale = ['00', '01', '02', '03'].find((hash) => !used.includes(hash))
    const edits = [{ op: 'replace', anchor: `1#${stale}`, content: 'TOKEN=' }]
    const outcome = await dispatchDirectToolCall(
      { callId: 'c', name: 'edit_file', argsJson: JSON.stringify({ path: '.env', hashline_edits: edits }) },
      contextFor('writer') as never
    )
    expect(JSON.stringify(outcome)).toContain('Its lines are not shown')
    expect(JSON.stringify(outcome)).not.toContain('abc123')
  })

  it('treats a home behind a link like any other', async () => {
    const real = home
    mkdirSync(join(root, 'user'))
    symlinkSync(join(root, '.orca'), join(root, 'user', '.orca'), 'junction')
    home = join(root, 'user', '.orca', 'bots', 'writer')
    writeFileSync(join(real, 'plan.txt'), 'plan')
    await expect(remove('plan.txt')).resolves.toMatchObject({ kind: 'result' })
    expect(proposals).toHaveLength(0)
    expect(existsSync(join(real, 'plan.txt'))).toBe(false)
  })

  it('still asks when the file is too large to save, and in strict mode', async () => {
    writeFileSync(join(home, 'big.bin'), '')
    truncateSync(join(home, 'big.bin'), BLOB_SNAPSHOT_MAX_BYTES + 1)
    void remove('big.bin')
    await nextPending(1)
    policy = 'approval'
    writeFileSync(join(home, 'plan.txt'), 'plan')
    void remove('plan.txt')
    await nextPending(2)
    expect(JSON.parse(pending()[1]!.payloadJson).matterScope).toBe('work')
  })
})
