// Regression suite for R3-2 War Room reality hardening (#1 P0, #13, #14, #15, #16).
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import SyncDatabase from '../sqlite/sync-database'
import { listBotGroupSharedFilesForGroup } from './bot-group-files'
import { resolveOwnerClarificationContinuation } from './bot-group-owner-clarification'
import type { BotGroupRuntime } from './bot-group-runtime'
import { BotGroupStore } from './bot-group-store'
import {
  MAX_TRANSCRIPT_SPILL_FILES,
  TRANSCRIPT_SPILL_SUBDIR,
  spillBotGroupReplyTranscript
} from './bot-group-transcript-spill'
import { botGroupTurnBody } from './bot-group-turn-body'

const { deliverTurnMock, vaultSecretsMock } = vi.hoisted(() => ({
  deliverTurnMock: vi.fn(async () => undefined),
  vaultSecretsMock: vi.fn(async () => [['sk', 'mock', 'vault', 'token', '987654321'].join('-')])
}))
vi.mock('./bot-group-delivery', () => ({
  deliverTurn: deliverTurnMock
}))
vi.mock('../pelago-direct/pelago-direct-vault-secrets', () => ({
  collectActiveModelFabricVaultSecrets: vaultSecretsMock
}))
vi.mock('./bot-structured-host', () => ({
  requireStructuredHost: async () => ({
    journalReads: () => ({
      operationWindow: async () => ({ snapshot: { items: [], submissions: [] } }),
      operationSent: async () => true
    })
  })
}))

import { handOffGroupMentions } from './bot-group-mention-handoffs'

const BOTS = [
  { id: 'lead-1', name: '技术主管', role: 'lead' as const },
  { id: 'spec-1', name: '方案架构师', role: 'member' as const },
  { id: 'spec-2', name: '财务专员', role: 'member' as const },
  { id: 'spec-3', name: '法务专员', role: 'member' as const }
] as const

let dir: string
let openDbs: SyncDatabase[] = []
let dbSeq = 0

function createWarRoom(options?: {
  folderPath?: string
  departments?: PelagoDepartmentRecord[]
  replyMode?: BotGroup['replyMode']
  peerMode?: boolean
}) {
  dbSeq += 1
  const db = new SyncDatabase(join(dir, `r3-2-hard-${dbSeq}.db`))
  openDbs.push(db)
  const store = new BotGroupStore(db)
  const bots = BOTS.map((b) => ({
    id: b.id,
    name: b.name,
    avatar: null,
    agent: 'pelago-direct' as const,
    paused: false,
    org: {
      role: options?.peerMode ? ('member' as const) : b.role,
      departmentId: 'dept-eng'
    }
  }))
  const group: BotGroup = {
    id: 'grp-warroom',
    name: '产品研发作战室',
    hostId: 'local',
    revision: 1,
    folder: 'grp-warroom',
    folderWorkspaceId: 'fw-warroom',
    createdAt: Date.now() - 5_000,
    members: bots.map((b) => ({ botId: b.id, sessionId: `bot-group-member-${b.id}` })),
    replyMode:
      options?.replyMode ?? (options?.peerMode ? { kind: 'mentions' } : { kind: 'bot', botId: 'lead-1' })
  }
  store.put(group)
  const configuredDepts = options?.departments
  const runtime = {
    bots: { list: () => bots, enabled: () => true },
    listFolderWorkspaces: () =>
      options?.folderPath
        ? [{ id: 'fw-warroom', folderPath: options.folderPath, isArchived: false, orcadRetained: false }]
        : [],
    pelagoOrg: configuredDepts
      ? new (class {
          private readonly items = configuredDepts
          async listDepartments() {
            return this.items
          }
          async getGroupMeta() {
            return null
          }
        })()
      : undefined
  }
  const groups = {
    store,
    runtime,
    changed: vi.fn(),
    queues: new Map(),
    deliveries: new Set()
  } as unknown as BotGroupRuntime
  return { store, groups, group, bots }
}

function appendRoot(
  store: BotGroupStore,
  id: string,
  botId: string,
  extra?: Partial<BotGroupMessage>
): BotGroupMessage {
  const bot = BOTS.find((b) => b.id === botId)!
  return store.append({
    id,
    groupId: 'grp-warroom',
    author: { kind: 'owner' },
    text: '请输出新定价方案并写入共享区',
    createdAt: Date.now() - 2_000,
    turns: [
      {
        operationId: `op-${id}-${botId}`,
        botId: bot.id,
        botName: bot.name,
        avatar: null,
        agent: 'pelago-direct',
        sessionId: `bot-group-member-${bot.id}`
      }
    ],
    ...extra
  })
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-r3-2-hard-'))
  openDbs = []
  deliverTurnMock.mockClear()
  vaultSecretsMock.mockClear()
})

afterEach(() => {
  for (const db of openDbs) {
    db.close()
  }
  openDbs = []
  rmSync(dir, { recursive: true, force: true })
})

describe('R3-2 Hardening #1 [P0]: Owner clarification answers stay attached to fan-out chain', () => {
  it('links Owner direct @Specialist reply after clarification wake and converges with Round-0 siblings', async () => {
    const sharedDir = join(dir, 'owner-direct')
    mkdirSync(sharedDir, { recursive: true })
    const { store, groups, group, bots } = createWarRoom({ folderPath: sharedDir })

    const root = appendRoot(store, 'post-owner-a', 'lead-1')
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@方案架构师 起草方案；@财务专员 测算毛利',
      saved: '@方案架构师 起草方案；@财务专员 测算毛利'
    })
    const fanouts = store
      .messages('grp-warroom')
      .filter((m) => m.fanoutParentOpId === root.turns[0]!.operationId)
    const archMsg = fanouts.find((m) => m.turns[0]?.botId === 'spec-1')!
    const finMsg = fanouts.find((m) => m.turns[0]?.botId === 'spec-2')!

    writeFileSync(join(sharedDir, 'margin-r0.md'), '# Margin\n+18%\n', 'utf8')
    await handOffGroupMentions(groups, finMsg, finMsg.turns[0]!, {
      full: '财务毛利测算已完成（margin-r0.md）。',
      saved: '财务毛利测算已完成（margin-r0.md）。'
    })
    await handOffGroupMentions(groups, archMsg, archMsg.turns[0]!, {
      full: '[待澄清] 请确认仅企业版还是含个人版？',
      saved: '[待澄清] 请确认仅企业版还是含个人版？'
    })

    const wake = store.messages('grp-warroom').find((m) => m.clarificationWake === true)!
    expect(wake).toBeDefined()

    // Owner clicks "Reply to clarify" -> sends `@方案架构师 仅面向企业版年付`
    const resolution = resolveOwnerClarificationContinuation({
      store,
      group,
      threadId: undefined,
      bots: bots as never,
      text: '@方案架构师 仅面向企业版年付',
      explicitSourceOpId: wake.clarificationSourceOpId
    })
    expect(resolution).toMatchObject({
      kind: 'specialist_answer',
      audience: ['spec-1'],
      messageFields: {
        rootRequestId: root.id,
        rootSequence: root.sequence,
        fanoutParentOpId: wake.turns[0]!.operationId,
        clarificationRound: 1
      }
    })

    const ownerReply = store.append({
      id: 'owner-clarify-1',
      groupId: 'grp-warroom',
      ...resolution!.messageFields,
      author: { kind: 'owner' },
      text: '@方案架构师 仅面向企业版年付',
      createdAt: Date.now(),
      turns: [
        {
          operationId: 'op-owner-spec-1',
          botId: 'spec-1',
          botName: '方案架构师',
          avatar: null,
          agent: 'pelago-direct',
          sessionId: 'bot-group-member-spec-1'
        }
      ]
    })

    // Specialist's turn body MUST contain BOTH Owner's direct answer and the original request!
    const specBody = botGroupTurnBody({
      message: ownerReply,
      original: root,
      botName: '方案架构师',
      roomName: '产品研发作战室',
      context: '[]'
    })
    const specPrompt = specBody.blocks[0]?.type === 'text' ? specBody.blocks[0].text : ''
    expect(specPrompt).toContain('仅面向企业版年付')
    expect(specPrompt).toContain(root.text)

    // Specialist finishes -> because Lead's clarificationWake turn is still running, convergence MUST wait until Lead settles!
    await handOffGroupMentions(groups, ownerReply, ownerReply.turns[0]!, {
      full: '已按老板口径完成企业版年付定价方案。',
      saved: '已按老板口径完成企业版年付定价方案。'
    })
    expect(store.messages('grp-warroom').filter((m) => m.synthesis === true)).toHaveLength(0)

    // Once Lead's wake settles (even if Lead also mentions @方案架构师), it MUST NOT double-dispatch @方案架构师,
    // and MUST immediately converge into final synthesis with BOTH Round-0 财务专员 and Owner-clarified 方案架构师!
    await handOffGroupMentions(groups, wake, wake.turns[0]!, {
      full: '@方案架构师 请按老板口径执行。',
      saved: '@方案架构师 请按老板口径执行。'
    })
    expect(
      store.messages('grp-warroom').filter((m) => m.id === `handoff:${wake.turns[0]!.operationId}:spec-1`)
    ).toHaveLength(0)
    const syntheses = store.messages('grp-warroom').filter((m) => m.synthesis === true)
    expect(syntheses).toHaveLength(1)
    expect(syntheses[0]?.convergedFrom).toEqual(['财务专员', '方案架构师'])
    const synthCtx = store.pendingContext(syntheses[0]!.turns[0]!.operationId) ?? ''
    expect(synthCtx).toContain('财务毛利测算已完成')
    expect(synthCtx).toContain('已按老板口径完成企业版年付定价方案')
    expect(synthCtx).toContain('margin-r0.md')
  })

  it('auto-routes Owner unmentioned answer back to Lead after Lead escalates to Owner in mentions mode', async () => {
    const { store, groups, group, bots } = createWarRoom({ replyMode: { kind: 'mentions' } })
    const root = appendRoot(store, 'post-owner-b', 'lead-1')
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@方案架构师 起草方案；@财务专员 测算毛利',
      saved: '@方案架构师 起草方案；@财务专员 测算毛利'
    })
    const fanouts = store
      .messages('grp-warroom')
      .filter((m) => m.fanoutParentOpId === root.turns[0]!.operationId)
    const archMsg = fanouts.find((m) => m.turns[0]?.botId === 'spec-1')!
    const finMsg = fanouts.find((m) => m.turns[0]?.botId === 'spec-2')!

    await handOffGroupMentions(groups, finMsg, finMsg.turns[0]!, {
      full: '毛利测算完成。',
      saved: '毛利测算完成。'
    })
    await handOffGroupMentions(groups, archMsg, archMsg.turns[0]!, {
      full: '[待澄清] 请确认折扣上限？',
      saved: '[待澄清] 请确认折扣上限？'
    })
    const wake = store.messages('grp-warroom').find((m) => m.clarificationWake === true)!
    // Lead escalates to Owner WITHOUT @mentioning specialist
    await handOffGroupMentions(groups, wake, wake.turns[0]!, {
      full: '老板，方案架构师需要您确认折扣上限后再定稿。',
      saved: '老板，方案架构师需要您确认折扣上限后再定稿。'
    })

    // Owner replies WITHOUT @mention -> must auto-route to Lead while preserving chain!
    const resolution = resolveOwnerClarificationContinuation({
      store,
      group,
      threadId: undefined,
      bots: bots as never,
      text: '折扣上限 15%'
    })
    expect(resolution).toMatchObject({
      kind: 'lead_answer',
      audience: ['lead-1'],
      messageFields: {
        rootRequestId: root.id,
        clarificationWake: true,
        clarificationRound: 1,
        clarificationSourceOpId: root.turns[0]!.operationId,
        clarificationPendingBotIds: ['spec-1']
      }
    })

    const ownerLeadMsg = store.append({
      id: 'owner-to-lead-1',
      groupId: 'grp-warroom',
      ...resolution!.messageFields,
      author: { kind: 'owner' },
      text: '折扣上限 15%',
      createdAt: Date.now(),
      turns: [
        {
          operationId: 'op-lead-after-owner',
          botId: 'lead-1',
          botName: '技术主管',
          avatar: null,
          agent: 'pelago-direct',
          sessionId: 'bot-group-member-lead-1'
        }
      ]
    })

    const leadBody = botGroupTurnBody({
      message: ownerLeadMsg,
      original: root,
      botName: '技术主管',
      roomName: '产品研发作战室',
      context: '[]'
    })
    const leadPrompt = leadBody.blocks[0]?.type === 'text' ? leadBody.blocks[0].text : ''
    expect(leadPrompt).toContain('折扣上限 15%')
    expect(leadPrompt).toContain(root.text)

    // Lead relays Owner's answer to @方案架构师 -> Specialist completes -> terminal synthesis merges Round 0 + Round 1!
    await handOffGroupMentions(groups, ownerLeadMsg, ownerLeadMsg.turns[0]!, {
      full: '@方案架构师 老板拍板折扣上限 15%，请完成方案。',
      saved: '@方案架构师 老板拍板折扣上限 15%，请完成方案。'
    })
    const specR1 = store
      .messages('grp-warroom')
      .find((m) => m.fanoutParentOpId === 'op-lead-after-owner')!
    expect(specR1).toBeDefined()
    await handOffGroupMentions(groups, specR1, specR1.turns[0]!, {
      full: '已按 15% 折扣上限完成方案。',
      saved: '已按 15% 折扣上限完成方案。'
    })
    const syntheses = store.messages('grp-warroom').filter((m) => m.synthesis === true)
    expect(syntheses).toHaveLength(1)
    expect(syntheses[0]?.convergedFrom).toEqual(['财务专员', '方案架构师'])
  })

  it('supersedes an earlier needs_clarification turn when Owner answers specialist before sibling settles', async () => {
    const { store, groups, group, bots } = createWarRoom()
    const root = appendRoot(store, 'post-owner-early', 'lead-1')
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@方案架构师 起草方案；@财务专员 测算毛利',
      saved: '@方案架构师 起草方案；@财务专员 测算毛利'
    })
    const fanouts = store
      .messages('grp-warroom')
      .filter((m) => m.fanoutParentOpId === root.turns[0]!.operationId)
    const archMsg = fanouts.find((m) => m.turns[0]?.botId === 'spec-1')!
    const finMsg = fanouts.find((m) => m.turns[0]?.botId === 'spec-2')!

    // Arch asks clarification while Fin is STILL running (no clarificationWake yet).
    await handOffGroupMentions(groups, archMsg, archMsg.turns[0]!, {
      full: '[待澄清] 请确认目标行业？',
      saved: '[待澄清] 请确认目标行业？'
    })
    const resolution = resolveOwnerClarificationContinuation({
      store,
      group,
      threadId: undefined,
      bots: bots as never,
      text: '@方案架构师 制造业客户',
      explicitSourceOpId: root.turns[0]!.operationId
    })
    expect(resolution).toMatchObject({
      kind: 'specialist_answer',
      messageFields: { fanoutParentOpId: root.turns[0]!.operationId }
    })

    const ownerReply = store.append({
      id: 'owner-early-clarify',
      groupId: 'grp-warroom',
      ...resolution!.messageFields,
      author: { kind: 'owner' },
      text: '@方案架构师 制造业客户',
      createdAt: Date.now(),
      turns: [
        {
          operationId: 'op-spec-1-early-fixed',
          botId: 'spec-1',
          botName: '方案架构师',
          avatar: null,
          agent: 'pelago-direct',
          sessionId: 'bot-group-member-spec-1'
        }
      ]
    })
    await handOffGroupMentions(groups, ownerReply, ownerReply.turns[0]!, {
      full: '制造业版本方案已完成。',
      saved: '制造业版本方案已完成。'
    })
    await handOffGroupMentions(groups, finMsg, finMsg.turns[0]!, {
      full: '财务部分完成。',
      saved: '财务部分完成。'
    })

    // Terminal synthesis MUST fire directly with ZERO stale clarification wake!
    expect(store.messages('grp-warroom').filter((m) => m.clarificationWake === true)).toHaveLength(0)
    const syntheses = store.messages('grp-warroom').filter((m) => m.synthesis === true)
    expect(syntheses).toHaveLength(1)
  })
})

describe('R3-2 Hardening #13 & #14: Spill pruning, separate Files quota, and Head+Tail inline synthesis', () => {
  it('prunes spill files beyond MAX_TRANSCRIPT_SPILL_FILES and keeps spills from evicting real deliverables', async () => {
    const sharedDir = join(dir, 'spill-quota')
    mkdirSync(sharedDir, { recursive: true })
    const { store, groups, group } = createWarRoom({ folderPath: sharedDir })
    const root = appendRoot(store, 'post-prune', 'lead-1')

    const notesDir = join(sharedDir, TRANSCRIPT_SPILL_SUBDIR)
    mkdirSync(notesDir, { recursive: true })
    const baseTime = Date.now() - 100_000
    for (let i = 0; i < MAX_TRANSCRIPT_SPILL_FILES + 5; i += 1) {
      const p = join(notesDir, `turn-spec-op${String(i).padStart(3, '0')}.md`)
      writeFileSync(p, `old transcript ${i}\n`, 'utf8')
      const t = new Date(baseTime + i * 1_000)
      utimesSync(p, t, t)
    }

    const latest = await spillBotGroupReplyTranscript(
      groups,
      group,
      root,
      { botId: 'spec-1', botName: '方案架构师', operationId: 'op-newest-keep' },
      'Latest full transcript body.'
    )
    expect(latest).not.toBeNull()
    const remaining = readdirSync(notesDir).filter((f) => f.endsWith('.md'))
    expect(remaining.length).toBeLessThanOrEqual(MAX_TRANSCRIPT_SPILL_FILES)
    expect(remaining).toContain('turn-spec-1-op-newest-keep.md')

    // Write 18 real deliverables with OLDER mtimes than the spills and list with limit 22.
    for (let i = 0; i < 18; i += 1) {
      const p = join(sharedDir, `deliverable-${String(i).padStart(2, '0')}.md`)
      writeFileSync(p, `# Real Deliverable ${i}\n`, 'utf8')
      const older = new Date(baseTime - 60_000 + i * 100)
      utimesSync(p, older, older)
    }

    const res = await listBotGroupSharedFilesForGroup(groups.runtime as never, group, {
      limit: 22,
      includeFullPath: true
    })
    const realReturned = res.files.filter((f) => !f.relativePath.startsWith('synthesis-notes/'))
    const spillReturned = res.files.filter((f) => f.relativePath.startsWith('synthesis-notes/'))
    expect(realReturned).toHaveLength(18)
    expect(spillReturned).toHaveLength(4)
    expect(res.truncated).toBe(true)
  })

  it('produces Head+Tail inline synthesis excerpt from verified spill file for >16k replies', async () => {
    const sharedDir = join(dir, 'head-tail')
    mkdirSync(sharedDir, { recursive: true })
    const { store, groups } = createWarRoom({ folderPath: sharedDir })
    const root = appendRoot(store, 'post-ht', 'lead-1')

    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@方案架构师 输出完整长报告',
      saved: '@方案架构师 输出完整长报告'
    })
    const archMsg = store
      .messages('grp-warroom')
      .find((m) => m.fanoutParentOpId === root.turns[0]!.operationId)!

    const fullLong = `EXEC_SUMMARY_HEAD_ALPHA_11111\n${'中间详细正文数据段落。'.repeat(2_200)}\nFINAL_CONCLUSION_TAIL_OMEGA_22222`
    expect(fullLong.length).toBeGreaterThan(16_000)
    // Simulate SQLite store clipping turn.reply to trailing 16k (which loses HEAD_ALPHA_11111).
    const clippedSaved = fullLong.slice(-16_000)
    expect(clippedSaved).not.toContain('EXEC_SUMMARY_HEAD_ALPHA_11111')

    await handOffGroupMentions(groups, archMsg, archMsg.turns[0]!, {
      full: fullLong,
      saved: clippedSaved
    })
    const synth = store.messages('grp-warroom').find((m) => m.synthesis === true)!
    const synthCtx = store.pendingContext(synth.turns[0]!.operationId) ?? ''
    expect(synthCtx).toContain('EXEC_SUMMARY_HEAD_ALPHA_11111')
    expect(synthCtx).toContain('FINAL_CONCLUSION_TAIL_OMEGA_22222')
    expect(synthCtx).toContain('middle omitted for synthesis budget')
  })
})

describe('R3-2 Hardening #15 & #16: Peer clarifying Q&A, partial clarification preservation, scope notice & dept truncation', () => {
  it('allows leaderless peer clarifying question B -> A -> B at hop 3 while capping hop 4', async () => {
    const { store, groups } = createWarRoom({ peerMode: true })
    const root = appendRoot(store, 'post-peer-q', 'lead-1')

    // Hop 1: A -> @B
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@方案架构师 请帮忙核对接口规范',
      saved: '@方案架构师 请帮忙核对接口规范'
    })
    const hop1 = store
      .messages('grp-warroom')
      .find((m) => m.handoffs === 1 && m.turns[0]?.botId === 'spec-1')!

    // Hop 2: B asks A a clarifying question!
    await handOffGroupMentions(groups, hop1, hop1.turns[0]!, {
      full: '[待澄清] @技术主管 请确认日期字段使用时间戳还是 ISO 8601 字符串？',
      saved: '[待澄清] @技术主管 请确认日期字段使用时间戳还是 ISO 8601 字符串？'
    })
    const hop2 = store
      .messages('grp-warroom')
      .find((m) => m.mentioned && m.handoffs === 2 && m.turns[0]?.botId === 'lead-1')!
    expect(hop2).toBeDefined()
    expect(hop2.peerClarificationAsk).toBe(true)
    expect(hop2.peerClosureReturn).toBeUndefined()

    // Hop 3: A answers @B -> B wakes cleanly with ZERO loop_blocked!
    await handOffGroupMentions(groups, hop2, hop2.turns[0]!, {
      full: '@方案架构师 统一使用 ISO 8601 字符串，请继续完成核对。',
      saved: '@方案架构师 统一使用 ISO 8601 字符串，请继续完成核对。'
    })
    const hop3 = store
      .messages('grp-warroom')
      .find((m) => m.handoffs === 3 && m.turns[0]?.botId === 'spec-1')!
    expect(hop3).toBeDefined()
    expect(
      store.messages('grp-warroom').filter((m) => m.handoffNotice?.reason === 'loop_blocked')
    ).toHaveLength(0)

    // Hop 4 attempt is still deterministically bounded by hop_limit!
    await handOffGroupMentions(groups, hop3, hop3.turns[0]!, {
      full: '@技术主管 还有另一个问题',
      saved: '@技术主管 还有另一个问题'
    })
    expect(
      store.messages('grp-warroom').find((m) => m.handoffNotice?.reason === 'hop_limit')
    ).toBeDefined()
  })

  it('preserves unanswered second specialist when Lead partially re-dispatches and emits clarification_scope notice for non-pending mentions', async () => {
    const { store, groups } = createWarRoom()
    const root = appendRoot(store, 'post-partial-clarify', 'lead-1')
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@方案架构师 起草方案；@财务专员 核算成本',
      saved: '@方案架构师 起草方案；@财务专员 核算成本'
    })
    const fanouts = store
      .messages('grp-warroom')
      .filter((m) => m.fanoutParentOpId === root.turns[0]!.operationId)
    const archMsg = fanouts.find((m) => m.turns[0]?.botId === 'spec-1')!
    const finMsg = fanouts.find((m) => m.turns[0]?.botId === 'spec-2')!

    // BOTH specialists ask for clarification in Round 0.
    await handOffGroupMentions(groups, archMsg, archMsg.turns[0]!, {
      full: '[待澄清] 请确认版本范围？',
      saved: '[待澄清] 请确认版本范围？'
    })
    await handOffGroupMentions(groups, finMsg, finMsg.turns[0]!, {
      full: '[待澄清] 请确认币种（人民币还是美元）？',
      saved: '[待澄清] 请确认币种（人民币还是美元）？'
    })
    const wake1 = store.messages('grp-warroom').find((m) => m.clarificationRound === 1)!
    expect(wake1.clarificationPendingBotIds?.sort()).toEqual(['spec-1', 'spec-2'])

    // Lead ONLY answers @方案架构师 and mistakenly mentions unrelated non-pending @法务专员!
    await handOffGroupMentions(groups, wake1, wake1.turns[0]!, {
      full: '@方案架构师 仅企业版；顺便 @法务专员 看一下。',
      saved: '@方案架构师 仅企业版；顺便 @法务专员 看一下。'
    })
    const scopeNotice = store
      .messages('grp-warroom')
      .find((m) => m.handoffNotice?.reason === 'clarification_scope')
    expect(scopeNotice?.handoffNotice?.targetNames).toEqual(['法务专员'])

    // When @方案架构师 completes, Round-0 unanswered @财务专员 MUST trigger Round 2 clarification wake (never silently dropped)!
    const archR1 = store
      .messages('grp-warroom')
      .find((m) => m.fanoutParentOpId === wake1.turns[0]!.operationId)!
    await handOffGroupMentions(groups, archR1, archR1.turns[0]!, {
      full: '企业版架构方案已完成。',
      saved: '企业版架构方案已完成。'
    })
    const wake2 = store.messages('grp-warroom').find((m) => m.clarificationRound === 2 && m.clarificationWake)!
    expect(wake2).toBeDefined()
    expect(wake2.clarificationPendingBotIds).toEqual(['spec-2'])

    // Clicking "Reply to clarify" on Round-0 spec-2 (passing old op-lead-0) MUST walk forward to live tip wake2!
    const { group, bots } = { group: store.get('grp-warroom'), bots: groups.runtime.bots.list() }
    const tipRes = resolveOwnerClarificationContinuation({
      store,
      group,
      threadId: undefined,
      bots,
      text: '@财务专员 使用人民币口径',
      explicitSourceOpId: root.turns[0]!.operationId
    })
    expect(tipRes).toMatchObject({
      kind: 'specialist_answer',
      audience: ['spec-2'],
      messageFields: {
        fanoutParentOpId: wake2.turns[0]!.operationId,
        clarificationRound: 2
      }
    })
  })

  it('sets truncated=true when linked department subtree exceeds MAX_WARROOM_DEPARTMENT_ZONES (6)', async () => {
    const fakeBotsRoot = join(dir, 'bots-trunc')
    const sharedDir = join(dir, 'channel-trunc')
    mkdirSync(sharedDir, { recursive: true })
    const departments: PelagoDepartmentRecord[] = [
      {
        deptId: 'dept-root',
        name: '总部门',
        kind: 'division',
        kindLabel: null,
        parentDeptId: null,
        headBotId: 'lead-1',
        linkedGroupId: 'grp-warroom',
        autoSyncChannel: true,
        charter: '',
        accentToken: 'primary',
        sortOrder: 0,
        modelPolicy: null,
        createdAt: 1,
        updatedAt: 1
      },
      ...Array.from({ length: 7 }, (_, i) => ({
        deptId: `dept-sub-${i + 1}`,
        name: `子部门 ${i + 1}`,
        kind: 'squad' as const,
        kindLabel: null,
        parentDeptId: 'dept-root',
        headBotId: null,
        linkedGroupId: null,
        autoSyncChannel: false,
        charter: '',
        accentToken: 'primary' as const,
        sortOrder: i + 1,
        modelPolicy: null,
        createdAt: 1,
        updatedAt: 1
      }))
    ]
    const rootDeliv = join(fakeBotsRoot, '_departments', 'dept-root', 'deliverables')
    mkdirSync(rootDeliv, { recursive: true })
    writeFileSync(join(rootDeliv, 'overview.md'), '# Overview\n', 'utf8')

    const { groups, group } = createWarRoom({ folderPath: sharedDir, departments })
    const res = await listBotGroupSharedFilesForGroup(groups.runtime as never, group, {
      includeFullPath: true,
      botsRootOverride: fakeBotsRoot
    })
    expect(res.truncated).toBe(true)
    expect(res.files.some((f) => f.relativePath === 'overview.md')).toBe(true)
  })
})
