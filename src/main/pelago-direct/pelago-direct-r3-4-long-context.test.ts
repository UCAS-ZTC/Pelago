import { describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { ModelFabricIrMessage, ModelFabricIrRequest } from '../model-fabric/model-fabric-ir-types'
import { formatCompletedImTurnText, readCompletedImTurnSnapshot } from '../im-bridge/im-bridge-turn-reply'
import {
  computeDirectContextBudget,
  estimateIrMessageTokens,
  estimateTextTokens
} from './pelago-direct-context-budget'
import { compactLiveTurnMessages } from './pelago-direct-context-compaction'
import { journalItemsToIrMessagesWithMeta } from './pelago-direct-journal-replay'
import { PelagoDirectPromptRegistry } from './pelago-direct-prompt-registry'
import { runPelagoDirectTurnLoop } from './pelago-direct-turn-loop'

function makeSink() {
  const items: unknown[] = []
  return {
    items,
    appendItem: vi.fn((_id, body) => {
      items.push(body)
    }),
    bindLiveText: vi.fn(),
    publishLiveText: vi.fn(),
    setContextUsage: vi.fn(),
    publish: vi.fn()
  }
}

function makeJournalMessage(seq: number, role: 'user' | 'assistant', text: string): AgentJournalRenderItem {
  return {
    itemId: `msg_${seq}`,
    sequence: seq,
    sequenceIndex: 0,
    body: {
      kind: 'message',
      role,
      state: 'completed',
      blocks: [{ type: 'text', text }]
    }
  } as unknown as AgentJournalRenderItem
}

function makeJournalTool(seq: number, name: string, path: string, output: string): AgentJournalRenderItem {
  return {
    itemId: `tool_${seq}`,
    sequence: seq,
    sequenceIndex: 0,
    body: {
      kind: 'tool-call',
      callId: `call_${seq}`,
      name,
      input: { path },
      state: 'completed',
      output: {
        head: output,
        byteLength: Buffer.byteLength(output, 'utf8'),
        digest: `sha_${seq}`,
        truncated: false
      }
    }
  } as unknown as AgentJournalRenderItem
}

describe('R3-4 heavy long-context budgeting, CJK accuracy, and two-stage compaction', () => {
  it('estimates CJK token density accurately and scales budgets cleanly from 8K local up to 1M cloud models', () => {
    const cjk1k = '长上下文测试约束条件必须保留'.repeat(80) // ~1040 CJK chars
    const ascii1k = 'long context test constraint '.repeat(35) // ~1015 ASCII chars
    const cjkTokens = estimateTextTokens(cjk1k)
    const asciiTokens = estimateTextTokens(ascii1k)
    expect(cjkTokens).toBeGreaterThan(asciiTokens * 3)
    expect(cjkTokens).toBeGreaterThan(1_000)

    const b8k = computeDirectContextBudget({ contextWindowTokens: 8_192, systemPrompts: ['sys'], tools: [] })
    const b32k = computeDirectContextBudget({ contextWindowTokens: 32_768, systemPrompts: ['sys'], tools: [] })
    const b200k = computeDirectContextBudget({ contextWindowTokens: 200_000, systemPrompts: ['sys'], tools: [] })
    const b1m = computeDirectContextBudget({ contextWindowTokens: 1_000_000, systemPrompts: ['sys'], tools: [] })

    expect(b8k.perToolResultBytes).toBe(4 * 1024)
    expect(b32k.perToolResultBytes).toBe(14 * 1024)
    expect(b200k.perToolResultBytes).toBe(40 * 1024)
    expect(b8k.replayTokenBudget).toBeLessThan(b32k.replayTokenBudget)
    expect(b32k.replayTokenBudget).toBeLessThan(b200k.replayTokenBudget)
    expect(b200k.replayTokenBudget).toBeLessThan(b1m.replayTokenBudget)
    // Long-context 200K/1M models are no longer artificially capped to the old 180 KiB replay limit.
    expect(b200k.replayMaxBytes).toBeGreaterThan(180 * 1024)
    expect(b1m.replayMaxBytes).toBeGreaterThan(b200k.replayMaxBytes)
  })

  it('replays a 45-turn dense CJK + large-tool-output conversation cleanly with atomic tool pairs and preserved initial constraints', () => {
    const items: AgentJournalRenderItem[] = []
    let seq = 1
    items.push(
      makeJournalMessage(
        seq++,
        'user',
        '【核心约束 CODE-ALPHA-9981】所有财报对比必须保留税前利润率、研发费用率与现金流三项核心指标，不得省略单位。'
      )
    )
    items.push(makeJournalMessage(seq++, 'assistant', '收到，已锁定核心约束 CODE-ALPHA-9981 与三项指标。'))
    for (let turn = 1; turn <= 44; turn += 1) {
      items.push(
        makeJournalMessage(
          seq++,
          'user',
          `第 ${turn} 轮需求：请继续深入核查季度模块-${turn} 的业务明细、异常波动以及供应链成本结构。` +
            '详细补充说明内容用于构造高密度中文长上下文对话轮次。'.repeat(12)
        )
      )
      if (turn % 3 === 0) {
        items.push(
          makeJournalTool(
            seq++,
            'read_file',
            `reports/q${(turn % 4) + 1}_module_${turn}.md`,
            `# 季度数据表 ${turn}\n` + '数据行：营收 12,450 万元，研发占比 18.4%，经营性现金流净额 +3,120 万元。\n'.repeat(40)
          )
        )
      }
      items.push(
        makeJournalMessage(
          seq++,
          'assistant',
          `第 ${turn} 轮分析完成：模块-${turn} 关键结论已整理，税前利润率与研发费用率均在预期区间内。` +
            '结论细节用于模拟真实多轮长回答内容。'.repeat(10)
        )
      )
    }

    // Tight 16K model token budget compacts older turns while preserving initial goal + recent context.
    const smallReplay = journalItemsToIrMessagesWithMeta(items, {
      maxTokens: 6_000,
      maxBytes: 24 * 1024,
      perMessageMaxBytes: 8 * 1024,
      perToolMaxBytes: 3 * 1024,
      digestMaxBytes: 3 * 1024
    })
    expect(smallReplay.compactedMessages).toBeGreaterThan(20)
    const firstText = smallReplay.messages[0]?.parts[0]?.kind === 'text' ? smallReplay.messages[0].parts[0].text : ''
    expect(firstText).toContain('Compacted Earlier Session Context')
    expect(firstText).toContain('CODE-ALPHA-9981')
    expect(firstText).toContain('reports/q')
    // No orphaned tool_result anywhere in replayed messages.
    const seenCalls = new Set<string>()
    for (const msg of smallReplay.messages) {
      for (const p of msg.parts) {
        if (p.kind === 'tool_call') {
          seenCalls.add(p.id)
        } else if (p.kind === 'tool_result') {
          expect(seenCalls.has(p.callId)).toBe(true)
        }
      }
    }

    // Large 200K model token budget retains the entire 45-turn conversation with ZERO compaction!
    const largeReplay = journalItemsToIrMessagesWithMeta(items, {
      maxTokens: 120_000,
      maxBytes: 480 * 1024,
      perMessageMaxBytes: 48 * 1024,
      perToolMaxBytes: 16 * 1024,
      digestMaxBytes: 12 * 1024
    })
    expect(largeReplay.compactedMessages).toBe(0)
    expect(largeReplay.messages.length).toBeGreaterThan(40)
  })

  it('Stage 1 shrinks older large tool_results first before dropping any conversation turn', () => {
    const messages: ModelFabricIrMessage[] = [
      { role: 'user', parts: [{ kind: 'text', text: 'Read all 5 architecture docs and summarize.' }] }
    ]
    for (let i = 1; i <= 5; i += 1) {
      messages.push({
        role: 'assistant',
        parts: [{ kind: 'tool_call', id: `c${i}`, name: 'read_file', argsJson: `{"path":"doc${i}.md"}` }]
      })
      messages.push({
        role: 'user',
        parts: [
          {
            kind: 'tool_result',
            callId: `c${i}`,
            name: 'read_file',
            text: `HEADER_${i}\n` + `Section ${i} dense content line for architecture spec.\n`.repeat(160) + `FOOTER_${i}`,
            isError: false
          }
        ]
      })
    }

    const totalBefore = messages.reduce((sum, m) => sum + estimateIrMessageTokens(m), 0)
    // Pick a token budget below totalBefore but comfortably above the Stage-1 trimmed size.
    const result = compactLiveTurnMessages(messages, {
      maxTokens: Math.floor(totalBefore * 0.45),
      pinnedCurrentTurnIndex: 0
    })

    expect(result.trimmedToolResults).toBe(4) // Older 4 trimmed; latest 5th untouched!
    expect(result.compactedMessages).toBe(0) // ZERO conversation turns dropped!
    expect(result.messages.length).toBe(messages.length)
    // Latest tool result still carries full content.
    const latestPart = result.messages.at(-1)?.parts[0]
    expect(latestPart?.kind === 'tool_result' && latestPart.text.includes('FOOTER_5')).toBe(true)
    expect(latestPart?.kind === 'tool_result' && latestPart.text.includes('trimmed from')).toBe(false)
    // Older tool results preserve head & tail with trim marker.
    const olderPart = result.messages[2]?.parts[0]
    expect(olderPart?.kind === 'tool_result' && olderPart.text.includes('HEADER_1')).toBe(true)
    expect(olderPart?.kind === 'tool_result' && olderPart.text.includes('trimmed from')).toBe(true)
  })

  it('Stage 2 pins the current turn user prompt during a 16-step tool loop even when earlier/intermediate units compact', () => {
    const originalCurrentPrompt =
      '【当前任务强约束 TASK-PIN-7744】必须在最终方案中给出三阶段迁移里程碑、回滚策略、灰度比例与 SLA 指标，缺一不可。'
    const messages: ModelFabricIrMessage[] = [
      { role: 'user', parts: [{ kind: 'text', text: '旧对话第 1 轮：背景介绍 ' + '背景材料 '.repeat(120) }] },
      { role: 'assistant', parts: [{ kind: 'text', text: '旧对话回复：了解背景 ' + '回复详情 '.repeat(120) }] },
      { role: 'user', parts: [{ kind: 'text', text: originalCurrentPrompt }] }
    ]
    const currentTurnIdx = 2
    for (let step = 1; step <= 16; step += 1) {
      messages.push({
        role: 'assistant',
        parts: [
          { kind: 'text', text: `正在检查第 ${step} 个模块的配置与依赖情况。` + '过程说明。'.repeat(30) },
          { kind: 'tool_call', id: `step_${step}`, name: 'read_file', argsJson: `{"path":"svc/mod_${step}.ts"}` }
        ]
      })
      messages.push({
        role: 'user',
        parts: [
          {
            kind: 'tool_result',
            callId: `step_${step}`,
            name: 'read_file',
            text: `MODULE_${step} OK\n` + '代码片段与指标记录。'.repeat(60),
            isError: false
          }
        ]
      })
    }

    const res = compactLiveTurnMessages(messages, {
      maxTokens: 2_600,
      digestMaxBytes: 2_048,
      pinnedCurrentTurnIndex: currentTurnIdx
    })
    expect(res.compactedMessages).toBeGreaterThan(0)
    // Current turn's full user prompt MUST survive intact inside the compacted messages!
    const allTexts = res.messages.flatMap((m) =>
      m.parts.flatMap((p) => (p.kind === 'text' ? [p.text] : []))
    )
    expect(allTexts.some((t) => t.includes(originalCurrentPrompt))).toBe(true)
    // Latest tool pair (step_16) MUST survive intact!
    const lastToolResult = res.messages.at(-1)?.parts.find((p) => p.kind === 'tool_result')
    expect(lastToolResult?.kind === 'tool_result' && lastToolResult.callId === 'step_16').toBe(true)

    // Running repeated compaction cycles MUST NOT stack duplicate digests onto messages[0]!
    const nextCycleMessages = [
      ...res.messages,
      { role: 'assistant' as const, parts: [{ kind: 'tool_call' as const, id: 'step_17', name: 'read_file', argsJson: '{"path":"svc/mod_17.ts"}' }] },
      { role: 'user' as const, parts: [{ kind: 'tool_result' as const, callId: 'step_17', name: 'read_file', text: 'MOD17 '.repeat(400), isError: false }] }
    ]
    const res2 = compactLiveTurnMessages(nextCycleMessages, {
      maxTokens: 2_200,
      digestMaxBytes: 2_048,
      pinnedCurrentTurnIndex: res.pinnedCurrentTurnIndex
    })
    const digestHeaders = res2.messages.flatMap((m) =>
      m.parts.flatMap((p) =>
        p.kind === 'text' && p.text.trimStart().startsWith('[Compacted Earlier Session Context')
          ? [p.text]
          : []
      )
    )
    expect(digestHeaders.length).toBeLessThanOrEqual(1)
    if (digestHeaders[0]) {
      expect(digestHeaders[0]).toContain('svc/mod_')
    }

    // No orphaned tool_result!
    const callIds = new Set(
      res.messages.flatMap((m) => m.parts.flatMap((p) => (p.kind === 'tool_call' ? [p.id] : [])))
    )
    for (const msg of res.messages) {
      for (const p of msg.parts) {
        if (p.kind === 'tool_result') {
          expect(callIds.has(p.callId)).toBe(true)
        }
      }
    }
  })
})

describe('R3-4 live turn overflow auto-recovery, iteration-1 preflight, max_tokens notice & IM error surfacing', () => {
  it('auto-compacts and recovers cleanly when upstream throws HTTP 400 context_length_exceeded', async () => {
    const sentTokenCounts: number[] = []
    const notices: { text: string; presentation?: string }[] = []
    let attempt = 0
    const streamIr = vi.fn(async (_meta, ir: ModelFabricIrRequest) => {
      attempt += 1
      sentTokenCounts.push(ir.messages.reduce((s, m) => s + estimateIrMessageTokens(m), 0))
      if (attempt === 1) {
        throw Object.assign(
          new Error("This model's maximum context length is 8192 tokens. However, your messages resulted in 9400 tokens."),
          { status: 400 }
        )
      }
      return {
        providerId: 'custom',
        modelId: 'local-8k',
        protocol: 'openai-chat' as const,
        events: (async function* () {
          yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
          yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Recovered after automatic compaction.' } as const
          yield { kind: 'block_stop', blockKey: 't0' } as const
          yield { kind: 'stream_end', stopReason: 'end_turn' } as const
        })(),
        getUsage: () => ({ inputTokens: 2_800, outputTokens: 40, cacheReadTokens: 0, cacheCreationTokens: 0 })
      }
    })

    const longHistory: ModelFabricIrMessage[] = []
    for (let i = 1; i <= 12; i += 1) {
      longHistory.push({ role: 'user', parts: [{ kind: 'text', text: `History Q${i}: ` + 'long historical detail '.repeat(25) }] })
      longHistory.push({ role: 'assistant', parts: [{ kind: 'text', text: `History A${i}: ` + 'long historical answer '.repeat(25) }] })
    }

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-overflow-recover',
      agent: 'pelago-direct',
      launchDirectory: process.cwd(),
      turnScope: { kind: 'turn', turnItemId: 't-ovf' },
      selection: { providerId: 'custom', modelId: 'local-8k' },
      policyVerified: true,
      contextProfile: {
        contextWindowTokens: 32_768,
        source: 'configured',
        isLocalProvider: true,
        isOllamaEndpoint: false,
        supportsTools: true,
        compactToolsMode: true
      },
      systemPrompts: ['You are Pelago Direct.'],
      history: longHistory,
      userParts: [{ kind: 'text', text: 'Give the final consolidated checklist.' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: { streamIr },
      signal: new AbortController().signal,
      emitNotice: (text, presentation) => notices.push({ text, presentation })
    })

    expect(res.outcome).toBe('completed')
    expect(attempt).toBe(2)
    expect(sentTokenCounts[1]!).toBeLessThan(sentTokenCounts[0]!)
    expect(notices.some((n) => n.presentation === 'compaction')).toBe(true)
  })

  it('returns structured contextFull failure when overflow persists after emergency retries', async () => {
    const streamIr = vi.fn(async () => {
      throw Object.assign(new Error('prompt is too long: exceeds maximum context window'), { status: 413 })
    })

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-overflow-hard',
      agent: 'pelago-direct',
      launchDirectory: process.cwd(),
      turnScope: { kind: 'turn', turnItemId: 't-hard' },
      selection: { providerId: 'custom', modelId: 'tiny-4k' },
      policyVerified: true,
      systemPrompts: ['sys'],
      history: [],
      userParts: [{ kind: 'text', text: 'A'.repeat(20_000) }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: { streamIr },
      signal: new AbortController().signal
    })

    expect(res.outcome).toBe('failed')
    expect(res.failure?.kind).toBe('contextFull')
    expect(res.failure?.detail?.text).toContain('/clear')
    expect(res.errorMessage).toContain('/clear')
  })

  it('emits a clear turn-notice when stopReason is max_tokens on a completed reply', async () => {
    const notices: string[] = []
    const streamIr = vi.fn(async () => ({
      providerId: 'cloud',
      modelId: 'gpt-4o',
      protocol: 'openai-chat' as const,
      events: (async function* () {
        yield { kind: 'block_start', blockKey: 't0', blockKind: 'text' } as const
        yield { kind: 'block_delta', blockKey: 't0', deltaType: 'text', text: 'Partial long report...' } as const
        yield { kind: 'block_stop', blockKey: 't0' } as const
        yield { kind: 'stream_end', stopReason: 'max_tokens' } as const
      })(),
      getUsage: () => ({ inputTokens: 1200, outputTokens: 8192, cacheReadTokens: 0, cacheCreationTokens: 0 })
    }))

    const res = await runPelagoDirectTurnLoop({
      sessionId: 'sess-max-tokens',
      agent: 'pelago-direct',
      launchDirectory: process.cwd(),
      turnScope: { kind: 'turn', turnItemId: 't-max' },
      selection: { providerId: 'cloud', modelId: 'gpt-4o' },
      policyVerified: true,
      systemPrompts: ['sys'],
      history: [],
      userParts: [{ kind: 'text', text: 'Write an exhaustive 20-page manual.' }],
      permissionMode: 'ask',
      interactionMode: 'default',
      readOnlyMode: null,
      alwaysAllowed: new Set<string>(),
      prompts: new PelagoDirectPromptRegistry(),
      sink: makeSink(),
      modelFabricService: { streamIr },
      signal: new AbortController().signal,
      emitNotice: (text) => notices.push(text)
    })

    expect(res.outcome).toBe('completed')
    expect(notices.some((n) => n.includes('output token limit'))).toBe(true)
  })

  it('surfaces Pelago Direct failure status text back to IM Bridge instead of bare failure message', async () => {
    const snap = await readCompletedImTurnSnapshot(
      async () => ({
        operationWindow: async () => ({
          snapshot: {
            items: [
              {
                itemId: 'u1',
                sequence: 1,
                sequenceIndex: 0,
                body: { kind: 'message', role: 'user', state: 'completed', blocks: [{ type: 'text', text: 'hi' }] }
              },
              {
                itemId: 'err1',
                sequence: 2,
                sequenceIndex: 0,
                turnScope: { kind: 'turn', turnItemId: 'turn1' },
                body: {
                  kind: 'status',
                  tone: 'error',
                  text: 'Context window exceeded even after compaction. Use /clear.'
                }
              },
              {
                itemId: 'turn1',
                sequence: 3,
                sequenceIndex: 0,
                body: {
                  kind: 'turn',
                  turnId: 'turn1',
                  userItemId: 'u1',
                  state: 'completed',
                  outcome: 'failure'
                }
              }
            ] as unknown as AgentJournalRenderItem[]
          }
        })
      }),
      'sess-im-1',
      'turn1'
    )
    expect(snap.ok).toBe(true)
    if (snap.ok) {
      expect(snap.rawReply).toContain('Context window exceeded')
      const formatted = formatCompletedImTurnText(
        {
          sessionId: 'sess-im-1',
          turnId: 'turn1',
          outcome: 'failure',
          quiet: false
        } as never,
        snap.rawReply
      )
      expect(formatted.failed).toBe(true)
      expect(formatted.text).toContain('Context window exceeded')
    }
  })
})
