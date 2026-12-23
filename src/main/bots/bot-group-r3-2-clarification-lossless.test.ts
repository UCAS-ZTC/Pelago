import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import SyncDatabase from '../sqlite/sync-database'
import {
  MAX_CLARIFICATION_ROUNDS,
  detectSpecialistClarificationRequest
} from './bot-group-clarification'
import { listBotGroupSharedFilesForGroup } from './bot-group-files'
import type { BotGroupRuntime } from './bot-group-runtime'
import { BotGroupStore } from './bot-group-store'
import { TRANSCRIPT_SPILL_SUBDIR } from './bot-group-transcript-spill'
import { botGroupTurnBody } from './bot-group-turn-body'

const MOCK_VAULT_SECRET = ['sk', 'mock', 'vault', 'token', '987654321'].join('-')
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
  const db = new SyncDatabase(join(dir, `r3-2-${dbSeq}.db`))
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
    replyMode: options?.replyMode ?? (options?.peerMode ? { kind: 'mentions' } : { kind: 'bot', botId: 'lead-1' })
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
    text: '请输出新定价方案文档并写入部门共享交付区',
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
  dir = mkdtempSync(join(tmpdir(), 'pelago-r3-2-'))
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

describe('R3-2 clarification-pending bidirectional War Room state machine', () => {
  it('detects explicit and natural clarification requests while avoiding false positives on finished reports', () => {
    expect(
      detectSpecialistClarificationRequest('[待澄清] @技术主管 请确认面向企业版还是个人版？', {
        mentionsDispatcher: true,
        hasOutwardTargets: false,
        leadNames: ['技术主管']
      })
    ).toMatchObject({ needed: true, question: expect.stringContaining('企业版') })

    // Standalone tag header extracts following bullet question (not fallback text).
    expect(
      detectSpecialistClarificationRequest('[待澄清]\n1. 折扣上限是 15% 还是 20%\n2. 是否含首年赠月', {
        mentionsDispatcher: false,
        hasOutwardTargets: false,
        leadNames: ['技术主管']
      })
    ).toMatchObject({ needed: true, question: expect.stringContaining('折扣上限') })

    // Real-LLM natural Chinese & English phrasing without bracket tag or @Lead.
    expect(
      detectSpecialistClarificationRequest(
        '在开始起草定价方案前，有 2 个关键问题需要确认：\n1. 目标客群是企业版还是个人版？',
        { mentionsDispatcher: false, hasOutwardTargets: false, leadNames: ['技术主管'] }
      )
    ).toMatchObject({ needed: true, question: expect.stringContaining('目标客群') })

    expect(
      detectSpecialistClarificationRequest(
        'Before drafting the pricing proposal, I have two quick questions:\n1. Should annual plans include onboarding?',
        { mentionsDispatcher: false, hasOutwardTargets: false, leadNames: ['Tech Lead'] }
      )
    ).toMatchObject({ needed: true, question: expect.stringContaining('annual plans') })

    // Finished report with polite closing MUST NOT false-positive.
    expect(
      detectSpecialistClarificationRequest(
        '已完成 Q4 财务测算并写入 deliverables/q4.md。\n\n核心结论：营收增长 28%。\n\n如有需要请随时告知。',
        { mentionsDispatcher: true, hasOutwardTargets: false, leadNames: ['技术主管'] }
      )
    ).toEqual({ needed: false })

    // Mid-table 【待确认】 inside a completed deliverable & URL query `?` MUST NOT false-positive.
    expect(
      detectSpecialistClarificationRequest(
        '已完成方案初稿并保存至 deliverables/plan.md。\n\n| 字段 | 状态 |\n|---|---|\n| 税率 | 【待确认】 |\n参考链接：https://example.com/pricing?tier=pro',
        { mentionsDispatcher: true, hasOutwardTargets: false, leadNames: ['技术主管'] }
      )
    ).toEqual({ needed: false })

    // Outward specialist-to-specialist sub-delegation MUST NOT be hijacked as clarification.
    expect(
      detectSpecialistClarificationRequest('@财务专员 能帮忙复核一下毛利率数据吗？', {
        mentionsDispatcher: false,
        hasOutwardTargets: true,
        leadNames: ['技术主管']
      })
    ).toEqual({ needed: false })
  })

  it('keeps Lead unlocked on specialist clarification, routes Lead answer back to specialist, and merges ancestor siblings into final synthesis', async () => {
    const sharedDir = join(dir, 'warroom-shared')
    mkdirSync(sharedDir, { recursive: true })
    const { store, groups } = createWarRoom({ folderPath: sharedDir })

    const root = appendRoot(store, 'post-clarify-1', 'lead-1')
    // Round 0: Lead delegates to 方案架构师 (spec-1) and 财务专员 (spec-2)
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@方案架构师 请起草定价方案；@财务专员 请测算毛利影响。',
      saved: '@方案架构师 请起草定价方案；@财务专员 请测算毛利影响。'
    })

    const fanouts = store
      .messages('grp-warroom')
      .filter((m) => m.fanoutParentOpId === root.turns[0]!.operationId)
    const archMsg = fanouts.find((m) => m.turns[0]?.botId === 'spec-1')!
    const finMsg = fanouts.find((m) => m.turns[0]?.botId === 'spec-2')!
    deliverTurnMock.mockClear()

    // 财务专员 writes a Round-0 file and completes.
    writeFileSync(join(sharedDir, 'margin-impact.md'), '# Margin Impact\n+12% GM\n', 'utf8')
    await handOffGroupMentions(groups, finMsg, finMsg.turns[0]!, {
      full: '已完成毛利测算，结果已保存 margin-impact.md。',
      saved: '已完成毛利测算，结果已保存 margin-impact.md。'
    })
    // Still waiting for 方案架构师 -> no wake yet.
    expect(store.messages('grp-warroom').filter((m) => m.clarificationWake || m.synthesis)).toHaveLength(0)

    // 方案架构师 replies with a clarification question directed at Lead!
    await handOffGroupMentions(groups, archMsg, archMsg.turns[0]!, {
      full: '[待澄清] @技术主管 在动笔前请确认：新定价方案仅面向企业版年付客户，还是同时覆盖个人版？',
      saved: '[待澄清] @技术主管 在动笔前请确认：新定价方案仅面向企业版年付客户，还是同时覆盖个人版？'
    })

    // Must wake Lead with `clarificationWake: true` (NOT `synthesis: true`!).
    const updatedArch = store.message(archMsg.id)!
    expect(updatedArch.turns[0]?.clarificationNeeded).toBe(true)
    expect(updatedArch.turns[0]?.clarificationQuestion).toContain('企业版')

    const wakes = store.messages('grp-warroom').filter((m) => m.clarificationWake === true)
    expect(wakes).toHaveLength(1)
    expect(store.messages('grp-warroom').filter((m) => m.synthesis === true)).toHaveLength(0)
    const wake = wakes[0]!
    expect(wake.clarificationRound).toBe(1)
    expect(wake.clarificationPendingBotIds).toEqual(['spec-1'])
    expect(wake.clarificationPendingNames).toEqual(['方案架构师'])
    expect(wake.turns[0]?.botId).toBe('lead-1')

    // Turn body on clarification wake prompts Lead that it may @mention specialist without synthesis lock!
    const wakeBody = botGroupTurnBody({
      message: wake,
      original: root,
      botName: '技术主管',
      roomName: '产品研发作战室',
      context: store.pendingContext(wake.turns[0]!.operationId) ?? '[]'
    })
    const wakePrompt = wakeBody.blocks[0]?.type === 'text' ? wakeBody.blocks[0].text : ''
    expect(wakePrompt).toContain('Clarification checkpoint (round 1)')
    expect(wakePrompt).not.toContain('automated follow-ups are locked')

    // Lead answers 方案架构师 (and cites completed 财务专员 in passing — only 方案架构师 wakes, with ZERO noisy loop_blocked notice!).
    deliverTurnMock.mockClear()
    await handOffGroupMentions(groups, wake, wake.turns[0]!, {
      full: '@方案架构师 仅面向企业版年付客户，参考 @财务专员 的毛利测算继续输出完整定价方案。',
      saved: '@方案架构师 仅面向企业版年付客户，参考 @财务专员 的毛利测算继续输出完整定价方案。'
    })
    expect(
      store.messages('grp-warroom').filter((m) => m.handoffNotice?.reason === 'loop_blocked')
    ).toHaveLength(0)

    const round1Fanouts = store
      .messages('grp-warroom')
      .filter((m) => m.fanoutParentOpId === wake.turns[0]!.operationId)
    expect(round1Fanouts).toHaveLength(1)
    expect(round1Fanouts[0]?.turns[0]?.botId).toBe('spec-1')
    expect(round1Fanouts[0]?.clarificationRound).toBe(1)
    expect(round1Fanouts[0]?.handoffs).toBe(2)

    // 方案架构师 now finishes its deliverable (with brackets in filename to verify bracket-preserving prompt hint!).
    writeFileSync(join(sharedDir, '[终稿]enterprise-pricing.md'), '# Enterprise Pricing\n$999/yr\n', 'utf8')
    await handOffGroupMentions(groups, round1Fanouts[0]!, round1Fanouts[0]!.turns[0]!, {
      full: '已按企业版年付口径完成完整定价方案并保存至 [终稿]enterprise-pricing.md。',
      saved: '已按企业版年付口径完成完整定价方案并保存至 [终稿]enterprise-pricing.md。'
    })

    // Terminal synthesis MUST now fire ONCE and merge BOTH 财务专员 (Round 0) and 方案架构师 (Round 1)!
    const syntheses = store.messages('grp-warroom').filter((m) => m.synthesis === true)
    expect(syntheses).toHaveLength(1)
    expect(syntheses[0]?.convergedFrom).toEqual(['财务专员', '方案架构师'])
    const synthCtx = store.pendingContext(syntheses[0]!.turns[0]!.operationId) ?? ''
    expect(synthCtx).toContain('已完成毛利测算')
    expect(synthCtx).toContain('已按企业版年付口径完成完整定价方案')
    expect(synthCtx).toContain('margin-impact.md')
    expect(synthCtx).toContain('[终稿]enterprise-pricing.md')
  })

  it('caps clarification rounds at MAX_CLARIFICATION_ROUNDS and forces terminal synthesis with notice', async () => {
    expect(MAX_CLARIFICATION_ROUNDS).toBe(2)
    const { store, groups } = createWarRoom()
    const root = appendRoot(store, 'post-cap-1', 'lead-1')

    // Round 0 fan-out
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@方案架构师 请评估方案',
      saved: '@方案架构师 请评估方案'
    })
    const r0Spec = store
      .messages('grp-warroom')
      .find((m) => m.fanoutParentOpId === root.turns[0]!.operationId)!

    // Specialist asks clarification #1 -> Lead wake #1
    await handOffGroupMentions(groups, r0Spec, r0Spec.turns[0]!, {
      full: '[待澄清] 请确认预算上限？',
      saved: '[待澄清] 请确认预算上限？'
    })
    const wake1 = store.messages('grp-warroom').find((m) => m.clarificationRound === 1 && m.clarificationWake)!
    expect(wake1).toBeDefined()

    // Lead answers #1 -> Specialist round 1
    await handOffGroupMentions(groups, wake1, wake1.turns[0]!, {
      full: '@方案架构师 预算 50 万。',
      saved: '@方案架构师 预算 50 万。'
    })
    const r1Spec = store
      .messages('grp-warroom')
      .find((m) => m.fanoutParentOpId === wake1.turns[0]!.operationId)!

    // Specialist asks clarification #2 -> Lead wake #2
    await handOffGroupMentions(groups, r1Spec, r1Spec.turns[0]!, {
      full: '[待澄清] 请确认上线日期？',
      saved: '[待澄清] 请确认上线日期？'
    })
    const wake2 = store.messages('grp-warroom').find((m) => m.clarificationRound === 2 && m.clarificationWake)!
    expect(wake2).toBeDefined()

    // Lead answers #2 -> Specialist round 2
    await handOffGroupMentions(groups, wake2, wake2.turns[0]!, {
      full: '@方案架构师 下月 1 日上线。',
      saved: '@方案架构师 下月 1 日上线。'
    })
    const r2Spec = store
      .messages('grp-warroom')
      .find((m) => m.fanoutParentOpId === wake2.turns[0]!.operationId)!

    // Specialist STILL asks clarification #3 -> MUST stop looping, emit clarification_limit notice, and force terminal synthesis!
    await handOffGroupMentions(groups, r2Spec, r2Spec.turns[0]!, {
      full: '[待澄清] 还需要确认第三个问题？',
      saved: '[待澄清] 还需要确认第三个问题？'
    })
    expect(store.messages('grp-warroom').filter((m) => m.clarificationWake)).toHaveLength(2)
    const limitNotice = store
      .messages('grp-warroom')
      .find((m) => m.handoffNotice?.reason === 'clarification_limit')
    expect(limitNotice?.handoffNotice).toMatchObject({
      reason: 'clarification_limit',
      maxRounds: 2,
      targetNames: ['方案架构师']
    })
    const finalSynthesis = store.messages('grp-warroom').find((m) => m.synthesis === true)
    expect(finalSynthesis).toBeDefined()
    const synthCtx = store.pendingContext(finalSynthesis!.turns[0]!.operationId) ?? ''
    expect(synthCtx).toContain('Maximum automated clarification rounds reached')
  })

  it('allows leaderless 3-hop natural peer closure A -> B -> C -> A without loop_blocked', async () => {
    const { store, groups } = createWarRoom({ peerMode: true })
    const root = appendRoot(store, 'post-peer-3', 'lead-1')

    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@方案架构师 请先看下可行性',
      saved: '@方案架构师 请先看下可行性'
    })
    const h1 = store.messages('grp-warroom').find((m) => m.handoffs === 1 && m.turns[0]?.botId === 'spec-1')!
    await handOffGroupMentions(groups, h1, h1.turns[0]!, {
      full: '@财务专员 麻烦补充成本估算',
      saved: '@财务专员 麻烦补充成本估算'
    })
    const h2 = store.messages('grp-warroom').find((m) => m.handoffs === 2 && m.turns[0]?.botId === 'spec-2')!
    await handOffGroupMentions(groups, h2, h2.turns[0]!, {
      full: '@技术主管 成本与可行性均已确认，请确认收尾',
      saved: '@技术主管 成本与可行性均已确认，请确认收尾'
    })
    const h3 = store
      .messages('grp-warroom')
      .find((m) => m.mentioned && m.handoffs === 3 && m.turns[0]?.botId === 'lead-1')!
    expect(h3).toBeDefined()
    expect(h3.peerClosureReturn).toBe(true)
    expect(store.messages('grp-warroom').filter((m) => m.handoffNotice?.reason === 'loop_blocked')).toHaveLength(0)
  })
})

describe('R3-2 lossless transcript spill & cross-zone department deliverables', () => {
  it('spills >16k full reply losslessly with vault-secret scrubbing and injects path into synthesis, while skipping untrusted roots', async () => {
    const sharedDir = join(dir, 'spill-shared')
    mkdirSync(sharedDir, { recursive: true })
    const { store, groups } = createWarRoom({ folderPath: sharedDir })

    const root = appendRoot(store, 'post-spill-1', 'lead-1')
    await handOffGroupMentions(groups, root, root.turns[0]!, {
      full: '@方案架构师 输出详尽长报告',
      saved: '@方案架构师 输出详尽长报告'
    })
    const archMsg = store
      .messages('grp-warroom')
      .find((m) => m.fanoutParentOpId === root.turns[0]!.operationId)!

    const fullLongReply = `HEAD_UNIQUE_DETAIL_99999 secret=${MOCK_VAULT_SECRET}\n${'详细分析段落内容。'.repeat(2_200)}\nTAIL_UNIQUE_DETAIL_88888`
    expect(fullLongReply.length).toBeGreaterThan(16_000)
    const savedTail = fullLongReply.slice(-16_000)
    expect(savedTail).not.toContain('HEAD_UNIQUE_DETAIL_99999')

    await handOffGroupMentions(groups, archMsg, archMsg.turns[0]!, {
      full: fullLongReply,
      saved: savedTail
    })

    const updatedArch = store.message(archMsg.id)!
    const spillRel = updatedArch.turns[0]?.fullReplyPath
    expect(spillRel).toMatch(new RegExp(`^${TRANSCRIPT_SPILL_SUBDIR}/turn-`))
    const onDisk = readFileSync(join(sharedDir, spillRel!), 'utf8')
    expect(onDisk).toContain('HEAD_UNIQUE_DETAIL_99999')
    expect(onDisk).toContain('TAIL_UNIQUE_DETAIL_88888')
    expect(onDisk).not.toContain(MOCK_VAULT_SECRET)

    const synthesis = store.messages('grp-warroom').find((m) => m.synthesis === true)!
    const synthCtx = store.pendingContext(synthesis.turns[0]!.operationId) ?? ''
    expect(synthCtx).toContain(spillRel!)
    expect(synthCtx).toContain('full lossless transcript saved at')

    // Untrusted external root MUST NOT write any spill file or expose local paths!
    const untrustedDir = join(dir, 'untrusted-shared')
    mkdirSync(untrustedDir, { recursive: true })
    const { store: uStore, groups: uGroups } = createWarRoom({ folderPath: untrustedDir })
    const untrustedRoot = appendRoot(uStore, 'post-ext-1', 'lead-1', {
      memorySource: 'Webhook external',
      triggeredBy: { source: 'github', actor: 'stranger' }
    })
    await handOffGroupMentions(uGroups, untrustedRoot, untrustedRoot.turns[0]!, {
      full: '@方案架构师 审核',
      saved: '@方案架构师 审核'
    })
    const uArch = uStore
      .messages('grp-warroom')
      .find((m) => m.fanoutParentOpId === untrustedRoot.turns[0]!.operationId)!
    await handOffGroupMentions(uGroups, uArch, uArch.turns[0]!, {
      full: fullLongReply,
      saved: savedTail
    })
    expect(uStore.message(uArch.id)!.turns[0]?.fullReplyPath).toBeUndefined()
    const uSynth = uStore.messages('grp-warroom').find((m) => m.synthesis === true)!
    const uCtx = uStore.pendingContext(uSynth.turns[0]!.operationId) ?? ''
    expect(uCtx).not.toContain('synthesis-notes/')
    expect(uCtx).not.toContain(untrustedDir)
  })

  it('discovers both channel workspace and linked department + sub-department deliverables while blocking sensitive files and symlinks', async () => {
    const fakeBotsRoot = join(dir, 'bots-root')
    const sharedDir = join(dir, 'channel-zone')
    const engDeliv = join(fakeBotsRoot, '_departments', 'dept-eng', 'deliverables')
    const subDeliv = join(fakeBotsRoot, '_departments', 'dept-eng-qa', 'deliverables')
    const outsideDir = join(dir, 'outside-zone')
    mkdirSync(sharedDir, { recursive: true })
    mkdirSync(engDeliv, { recursive: true })
    mkdirSync(subDeliv, { recursive: true })
    mkdirSync(outsideDir, { recursive: true })

    writeFileSync(join(sharedDir, 'channel-notes.md'), '# Notes\n', 'utf8')
    writeFileSync(join(engDeliv, 'pricing-v2.md'), '# Pricing v2\n', 'utf8')
    writeFileSync(join(engDeliv, '.env'), 'SECRET=1\n', 'utf8')
    writeFileSync(join(engDeliv, 'credentials.json'), '{"k":"v"}', 'utf8')
    writeFileSync(join(subDeliv, 'qa-checklist.md'), '# QA\n', 'utf8')
    const outsideSecret = join(outsideDir, 'escape.txt')
    writeFileSync(outsideSecret, 'nope', 'utf8')
    try {
      symlinkSync(outsideSecret, join(engDeliv, 'leak-link.md'))
    } catch {
      // Unprivileged Windows without Developer Mode may disallow symlink creation.
    }

    const departments: PelagoDepartmentRecord[] = [
      {
        deptId: 'dept-eng',
        name: '产品研发部',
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
      {
        deptId: 'dept-eng-qa',
        name: '质量保障组',
        kind: 'squad',
        kindLabel: null,
        parentDeptId: 'dept-eng',
        headBotId: null,
        linkedGroupId: null,
        autoSyncChannel: false,
        charter: '',
        accentToken: 'primary',
        sortOrder: 1,
        modelPolicy: null,
        createdAt: 1,
        updatedAt: 1
      }
    ]

    const { groups, group } = createWarRoom({ folderPath: sharedDir, departments })
    const localRes = await listBotGroupSharedFilesForGroup(groups.runtime as never, group, {
      includeFullPath: true,
      botsRootOverride: fakeBotsRoot
    })
    expect(localRes.folderExists).toBe(true)
    expect(
      localRes.files
        .map((f) => `${f.zone}:${f.zoneLabel ?? ''}:${f.relativePath}`)
        .sort()
    ).toEqual([
      'channel::channel-notes.md',
      'department:产品研发部:pricing-v2.md',
      'department:质量保障组:qa-checklist.md'
    ])
    expect(localRes.files.every((f) => Boolean(f.fullPath))).toBe(true)

    // Remote / paired-device calls MUST omit local fullPath across ALL zones!
    const remoteRes = await listBotGroupSharedFilesForGroup(groups.runtime as never, group, {
      includeFullPath: false,
      botsRootOverride: fakeBotsRoot
    })
    expect(remoteRes.files.every((f) => f.fullPath === undefined)).toBe(true)

    // Authorization scoping: a bot outside dept-eng MUST NOT see dept-eng deliverables!
    const hrDeliv = join(fakeBotsRoot, '_departments', 'dept-hr', 'deliverables')
    mkdirSync(hrDeliv, { recursive: true })
    writeFileSync(join(hrDeliv, 'payroll.md'), '# Payroll\n', 'utf8')
    const allDepts: PelagoDepartmentRecord[] = [
      ...departments,
      {
        deptId: 'dept-hr',
        name: '人力资源部',
        kind: 'department',
        kindLabel: null,
        parentDeptId: null,
        headBotId: null,
        linkedGroupId: null,
        autoSyncChannel: false,
        charter: '',
        accentToken: 'primary',
        sortOrder: 2,
        modelPolicy: null,
        createdAt: 1,
        updatedAt: 1
      }
    ]
    const { groups: authGroups, group: authGroup, bots: authBots } = createWarRoom({
      folderPath: sharedDir,
      departments: allDepts
    })
    // Move spec-3 to dept-hr and remove linkedGroupId to simulate cross-dept squad room.
    authBots.find((b) => b.id === 'spec-3')!.org = { role: 'member', departmentId: 'dept-hr' }
    allDepts[0] = { ...allDepts[0]!, linkedGroupId: null }
    const leadScoped = await listBotGroupSharedFilesForGroup(authGroups.runtime as never, authGroup, {
      includeFullPath: true,
      authorizedForBotId: 'lead-1',
      botsRootOverride: fakeBotsRoot
    })
    expect(leadScoped.files.some((f) => f.relativePath === 'payroll.md')).toBe(false)
    expect(leadScoped.files.some((f) => f.relativePath === 'pricing-v2.md')).toBe(true)
  })

  it('scrubs vault secrets in clarificationQuestion, fails closed on vault error, preserves Round-0 errors, and avoids deadlocking on paused pending specialist', async () => {
    const sharedDir = join(dir, 'hardening-shared')
    mkdirSync(sharedDir, { recursive: true })
    const { store, groups, bots } = createWarRoom({ folderPath: sharedDir })

    // 1. Secret inside clarification question MUST be scrubbed before SQLite persistence.
    const root1 = appendRoot(store, 'post-sec-q', 'lead-1')
    await handOffGroupMentions(groups, root1, root1.turns[0]!, {
      full: '@方案架构师 @财务专员 @法务专员 协同处理',
      saved: '@方案架构师 @财务专员 @法务专员 协同处理'
    })
    const fanouts = store
      .messages('grp-warroom')
      .filter((m) => m.fanoutParentOpId === root1.turns[0]!.operationId)
    const arch = fanouts.find((m) => m.turns[0]?.botId === 'spec-1')!
    const fin = fanouts.find((m) => m.turns[0]?.botId === 'spec-2')!
    const legal = fanouts.find((m) => m.turns[0]?.botId === 'spec-3')!

    // Legal fails in Round 0.
    store.update({ ...legal, turns: legal.turns.map((t) => ({ ...t, error: 'Upstream 503' })) })
    // Arch asks clarification containing a vault secret.
    await handOffGroupMentions(groups, arch, arch.turns[0]!, {
      full: `[待澄清] 请确认密钥 ${MOCK_VAULT_SECRET} 对应的环境口径？`,
      saved: `[待澄清] 请确认密钥 ${MOCK_VAULT_SECRET} 对应的环境口径？`
    })
    expect(store.message(arch.id)!.turns[0]?.clarificationQuestion).not.toContain(
      MOCK_VAULT_SECRET
    )
    // Fin completes -> Lead wakes for Arch clarification.
    await handOffGroupMentions(groups, fin, fin.turns[0]!, {
      full: '财务测算已完成。',
      saved: '财务测算已完成。'
    })
    const wake = store.messages('grp-warroom').find((m) => m.clarificationWake === true)!
    expect(wake).toBeDefined()
    // Lead answers Arch -> Arch completes -> Round-0 Legal failure MUST still appear in final synthesis!
    await handOffGroupMentions(groups, wake, wake.turns[0]!, {
      full: '@方案架构师 按生产口径处理。',
      saved: '@方案架构师 按生产口径处理。'
    })
    const archR1 = store
      .messages('grp-warroom')
      .find((m) => m.fanoutParentOpId === wake.turns[0]!.operationId)!
    await handOffGroupMentions(groups, archR1, archR1.turns[0]!, {
      full: '方案已定稿。',
      saved: '方案已定稿。'
    })
    const synth1 = store.messages('grp-warroom').find((m) => m.synthesis === true)!
    const synth1Ctx = store.pendingContext(synth1.turns[0]!.operationId) ?? ''
    expect(synth1Ctx).toContain('Upstream 503')
    expect(synth1Ctx).toContain('\\"法务专员\\": failed')

    // 2. Paused pending specialist MUST fall through to terminal synthesis (never emit un-dispatchable clarificationWake).
    const root2 = appendRoot(store, 'post-paused-spec', 'lead-1')
    await handOffGroupMentions(groups, root2, root2.turns[0]!, {
      full: '@方案架构师 @财务专员 检查',
      saved: '@方案架构师 @财务专员 检查'
    })
    const f2 = store
      .messages('grp-warroom')
      .filter((m) => m.fanoutParentOpId === root2.turns[0]!.operationId)
    const arch2 = f2.find((m) => m.turns[0]?.botId === 'spec-1')!
    const fin2 = f2.find((m) => m.turns[0]?.botId === 'spec-2')!
    await handOffGroupMentions(groups, arch2, arch2.turns[0]!, {
      full: '[待澄清] 需要确认版本？',
      saved: '[待澄清] 需要确认版本？'
    })
    // Arch is paused before Fin finishes!
    bots.find((b) => b.id === 'spec-1')!.paused = true
    await handOffGroupMentions(groups, fin2, fin2.turns[0]!, {
      full: '财务部分完成。',
      saved: '财务部分完成。'
    })
    expect(store.message(`clarification:${root2.turns[0]!.operationId}`)).toBeNull()
    expect(store.message(`synthesis:${root2.turns[0]!.operationId}`)).not.toBeNull()

    // 3. Vault read error MUST fail closed (no unscrubbed spill written to disk on either early or convergence spill).
    vaultSecretsMock.mockRejectedValue(new Error('keychain locked'))
    try {
      const root3 = appendRoot(store, 'post-vault-err', 'lead-1')
      await handOffGroupMentions(groups, root3, root3.turns[0]!, {
        full: '@财务专员 输出长文本',
        saved: '@财务专员 输出长文本'
      })
      const fin3 = store
        .messages('grp-warroom')
        .find((m) => m.fanoutParentOpId === root3.turns[0]!.operationId)!
      const longSecretText = `SECRET_RAW_TOKEN_ABC ${'内容'.repeat(3_000)}`
      await handOffGroupMentions(groups, fin3, fin3.turns[0]!, {
        full: longSecretText,
        saved: longSecretText
      })
      expect(store.message(fin3.id)!.turns[0]?.fullReplyPath).toBeUndefined()
    } finally {
      vaultSecretsMock.mockResolvedValue([MOCK_VAULT_SECRET])
    }
  })
})
