// Unit tests for W1-01: 3-tier context compaction (L1 watermark, L2 4-part anchored, L0 fallback) & usage calibration.
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  formatAnchoredCheckpointForHandoff,
  resolveSmartHandoffCheckpoint
} from '../bots/pelago-model-routing/pelago-handoff-checkpoint'
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import {
  ANCHORED_CHECKPOINT_PREFIX,
  compactDirectContextThreeTier,
  finalizeSummary,
  gapCandidates
} from './pelago-direct-context-compaction'
import {
  createInitialCalibrationState,
  decideDirectAutoCompaction,
  estimateCalibratedContextTokens,
  isCrossModelFamily,
  markCompactionExecuted,
  modelTokenizerFamily,
  recordMeasuredUsageCalibration,
  resetSessionCalibrationStatesForTests,
  thrashReArmThresholdTokens,
  wireToEstimateRatio
} from './pelago-direct-context-usage'
import {
  clearIrToolOutputsWithWatermark,
  loadSessionToolClearingWatermark,
  resetToolClearingWatermarksForTests,
  saveSessionToolClearingWatermark,
  TOOL_CLEARING_MIN_SAVED_TOKENS
} from './pelago-direct-tool-clearing'

function makeToolPair(
  callId: string,
  name: string,
  path: string,
  outputText: string,
  isError = false
): ModelFabricIrMessage[] {
  return [
    {
      role: 'assistant',
      parts: [{ kind: 'tool_call', id: callId, name, argsJson: JSON.stringify({ path }) }]
    },
    {
      role: 'user',
      parts: [{ kind: 'tool_result', callId, name, text: outputText, isError }]
    }
  ]
}

describe('W1-01 L1 persistent monotonic tool-output clearing watermark', () => {
  let tempRoot: string

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'pelago-w1-01-'))
    resetToolClearingWatermarksForTests()
    resetSessionCalibrationStatesForTests()
  })

  afterEach(async () => {
    resetToolClearingWatermarksForTests()
    resetSessionCalibrationStatesForTests()
    await rm(tempRoot, { recursive: true, force: true })
  })

  it('never mutates earlier tool outputs when reclaimable savings are below 8,000 tokens (preserves Prompt Cache)', async () => {
    const messages: ModelFabricIrMessage[] = [
      { role: 'user', parts: [{ kind: 'text', text: 'Inspect modules.' }] },
      ...makeToolPair('call-1', 'read_file', 'src/a.ts', 'alpha content line\n'.repeat(120)),
      ...makeToolPair('call-2', 'read_file', 'src/b.ts', 'beta content line\n'.repeat(120)),
      ...makeToolPair('call-3', 'read_file', 'src/c.ts', 'gamma content line\n'.repeat(60)),
      ...makeToolPair('call-4', 'read_file', 'src/d.ts', 'delta content line\n'.repeat(60)),
      ...makeToolPair('call-5', 'read_file', 'src/e.ts', 'epsilon content line\n'.repeat(60))
    ]
    const res = await clearIrToolOutputsWithWatermark(messages, {
      sessionId: 'sess-small-savings',
      targetTokenLimit: 12_000,
      storageRoot: tempRoot
    })
    expect(res.advanced).toBe(false)
    expect(res.clearedCount).toBe(0)
    expect(res.watermark.toolOutputsClearedThrough).toBe(-1)
    expect(res.messages).toEqual(messages)
    expect(TOOL_CLEARING_MIN_SAVED_TOKENS).toBe(8_000)
  })

  it('advances watermark monotonically at >=8K tokens, scrubs secrets before 0o600 disk archive, and keeps prefix stable', async () => {
    const syntheticSecret = ['sk', 'proj', 'vault', 'w101secret999'].join('-')
    const bigBlock = `Export report line containing token=${syntheticSecret} and diagnostic payload.\n`.repeat(300)
    const messages: ModelFabricIrMessage[] = [
      { role: 'user', parts: [{ kind: 'text', text: 'Analyze logs.' }] },
      ...makeToolPair('c-1', 'read_file', 'logs/one.log', `LOG_ONE_HEAD\n${bigBlock}`),
      ...makeToolPair('c-2', 'read_file', 'logs/two.log', `LOG_TWO_HEAD\n${bigBlock}`),
      ...makeToolPair('c-3', 'read_file', 'logs/three.log', 'short ok'),
      ...makeToolPair('c-4', 'read_file', 'logs/four.log', 'recent-1 '.repeat(120)),
      ...makeToolPair('c-5', 'read_file', 'logs/five.log', 'recent-2 '.repeat(120)),
      ...makeToolPair('c-6', 'read_file', 'logs/six.log', 'recent-3 '.repeat(120))
    ]

    const first = await clearIrToolOutputsWithWatermark(messages, {
      sessionId: 'sess-l1-archive',
      targetTokenLimit: 12_000,
      vaultSecrets: [syntheticSecret],
      storageRoot: tempRoot,
      now: 1_750_000_000_000
    })

    expect(first.advanced).toBe(true)
    expect(first.savedTokens).toBeGreaterThanOrEqual(8_000)
    expect(first.clearedCount).toBe(2)
    expect(first.watermark.toolOutputsClearedThrough).toBe(1)
    expect(first.watermark.toolOutputsClearedThroughCallId).toBe('c-2')
    expect(first.archivePath).toBeTruthy()

    const archiveBody = await readFile(first.archivePath!, 'utf8')
    expect(archiveBody).toContain('LOG_ONE_HEAD')
    expect(archiveBody).toContain('LOG_TWO_HEAD')
    expect(archiveBody).not.toContain(syntheticSecret)
    if (process.platform !== 'win32') {
      const st = await stat(first.archivePath!)
      expect(st.mode & 0o777).toBe(0o600)
    }

    // Newest 3 outputs stay intact; short output stays intact.
    const latestPart = first.messages.at(-1)?.parts[0]
    expect(latestPart?.kind === 'tool_result' && latestPart.text.includes('recent-3')).toBe(true)
    const clearedFirstPart = first.messages[2]?.parts[0]
    expect(clearedFirstPart?.kind === 'tool_result' && clearedFirstPart.text.includes('Tool output cleared')).toBe(true)

    // Reload from disk on next turn with one small new tool output (<8K additional savings):
    // Watermark must NOT advance and previously cleared pointer text stays byte-for-byte identical.
    resetToolClearingWatermarksForTests()
    const reloadedWm = await loadSessionToolClearingWatermark('sess-l1-archive', tempRoot)
    expect(reloadedWm.toolOutputsClearedThrough).toBe(1)
    expect(reloadedWm.toolOutputsClearedThroughCallId).toBe('c-2')

    const nextTurnMessages = [
      ...messages,
      ...makeToolPair('c-7', 'read_file', 'logs/seven.log', 'tiny extra output '.repeat(40))
    ]
    const second = await clearIrToolOutputsWithWatermark(nextTurnMessages, {
      sessionId: 'sess-l1-archive',
      targetTokenLimit: 12_000,
      vaultSecrets: [syntheticSecret],
      storageRoot: tempRoot,
      now: 1_750_000_010_000
    })
    expect(second.advanced).toBe(false)
    expect(second.appliedExisting).toBe(true)
    expect(second.messages[2]).toEqual(first.messages[2])

    // Monotonic guard: saving a lower watermark index never regresses.
    await saveSessionToolClearingWatermark(
      { ...reloadedWm, toolOutputsClearedThrough: 0, toolOutputsClearedThroughCallId: 'c-1' },
      tempRoot
    )
    const afterAttemptedRegression = await loadSessionToolClearingWatermark('sess-l1-archive', tempRoot)
    expect(afterAttemptedRegression.toolOutputsClearedThrough).toBe(1)
  })
})

describe('W1-01 L2 4-part anchored iterative compaction, hard-fact conservation, gap pass & L0 fallback', () => {
  let tempRoot: string

  beforeEach(async () => {
    tempRoot = await mkdtemp(join(tmpdir(), 'pelago-w1-01-l2-'))
    resetToolClearingWatermarksForTests()
  })

  afterEach(async () => {
    resetToolClearingWatermarksForTests()
    await rm(tempRoot, { recursive: true, force: true })
  })

  it('executes 4-part anchored compaction, runs Chain-of-Density gap verification, and conserves dropped hard facts', async () => {
    const evictedSecret = ['ghp', 'w101token', 'abcdef1234567890'].join('_')
    const messages: ModelFabricIrMessage[] = [
      {
        role: 'user',
        parts: [
          {
            kind: 'text',
            text: `Always preserve Model Routing Center terminology and never expose ${evictedSecret}.\nWorking on branch \`feat/w1-compact-watch\` and file \`src/main/pelago-direct/pelago-direct-stream-watchdog.ts\`. ${'Additional context details for budget overflow. '.repeat(90)}`
          }
        ]
      },
      {
        role: 'assistant',
        parts: [
          {
            kind: 'text',
            text: `Updated \`DirectStreamWatchdog\` in \`src/main/pelago-direct/pelago-direct-stream-watchdog.ts\`. Still investigating error \`TS2345\` and \`ECONNRESET\` during test run. ${'Detailed progress commentary. '.repeat(90)}`
          }
        ]
      },
      {
        role: 'user',
        parts: [{ kind: 'text', text: 'Continue with the final verification step.' }]
      }
    ]

    const phases: string[] = []
    const runner = vi.fn(async (prompt: string, _signal: AbortSignal, meta?: { phase: 'checkpoint' | 'gap' }) => {
      phases.push(meta?.phase ?? 'unknown')
      if (meta?.phase === 'checkpoint') {
        // Deliberately omit several hard facts and scramble headings to test finalizeSummary + gap pass!
        return {
          modelUsed: 'economy/fast-model',
          text: [
            '<analysis>scratchpad removed</analysis>',
            '## 2. Completed Progress',
            '- Implemented core watchdog class',
            '## 1. Goal & Constraints',
            '- Ship W1 compaction and watchdog',
            '## 3. Modified Files & Hard Facts',
            '- None',
            '## 4. Pending & Next Steps',
            '- Run remote verification'
          ].join('\n')
        }
      }
      // Gap verification response: keep branch + error, try unsure drop on watchdog file (must be overridden to keep!).
      expect(prompt).toContain('pelago-direct-stream-watchdog.ts')
      return {
        modelUsed: 'economy/fast-model',
        text: [
          '1: keep -- Active branch `feat/w1-compact-watch`',
          '2: drop -- not sure if still needed',
          '3: keep -- Unresolved compiler error `TS2345`'
        ].join('\n')
      }
    })

    const res = await compactDirectContextThreeTier(messages, {
      sessionId: 'sess-l2-anchored',
      modelId: 'claude-sonnet-4',
      contextWindowTokens: 128_000,
      maxTokens: 1_200,
      keepRecentUnits: 1,
      vaultSecrets: [evictedSecret],
      storageRoot: tempRoot,
      economyRunner: runner
    })

    expect(res.tierUsed).toBe('L2_anchored')
    expect(res.gapPassExecuted).toBe(true)
    expect(phases).toEqual(['checkpoint', 'gap'])
    expect(res.checkpointText).toBeTruthy()
    expect(res.checkpointText).toContain(ANCHORED_CHECKPOINT_PREFIX)
    expect(res.checkpointText).toContain('## 1. Goal & Constraints')
    expect(res.checkpointText).toContain('## 2. Completed Progress')
    expect(res.checkpointText).toContain('## 3. Modified Files & Hard Facts')
    expect(res.checkpointText).toContain('## 4. Pending & Next Steps')
    // Hard facts deterministically conserved & secrets scrubbed!
    expect(res.checkpointText).toContain('src/main/pelago-direct/pelago-direct-stream-watchdog.ts')
    expect(res.checkpointText).toContain('DirectStreamWatchdog')
    expect(res.checkpointText).toContain('feat/w1-compact-watch')
    expect(res.checkpointText).toContain('TS2345')
    expect(res.checkpointText).toContain('ECONNRESET')
    expect(res.checkpointText).not.toContain(evictedSecret)
    expect(res.checkpointText).not.toContain('<analysis>')
    expect(res.archivePaths.length).toBeGreaterThanOrEqual(1)

    // Second iterative compaction passes <previous-checkpoint> and chains archive paths cleanly.
    const round2Messages: ModelFabricIrMessage[] = [
      ...res.messages,
      { role: 'assistant', parts: [{ kind: 'text', text: 'Next step completed on `src/main/model-fabric/model-fabric-ratelimit-headers.ts`. '.repeat(45) }] },
      { role: 'user', parts: [{ kind: 'text', text: 'Now summarize final state.' }] }
    ]
    const round2 = await compactDirectContextThreeTier(round2Messages, {
      sessionId: 'sess-l2-anchored',
      modelId: 'claude-sonnet-4',
      contextWindowTokens: 128_000,
      maxTokens: 1_000,
      keepRecentUnits: 1,
      storageRoot: tempRoot,
      economyRunner: async (prompt, _sig, meta) => {
        if (meta?.phase === 'checkpoint') {
          expect(prompt).toContain('<previous-checkpoint>')
          return {
            modelUsed: 'economy/fast-model',
            text: '## 1. Goal & Constraints\n- Ship W1\n## 2. Completed Progress\n- Updated headers\n## 3. Modified Files & Hard Facts\n- `src/main/model-fabric/model-fabric-ratelimit-headers.ts`\n## 4. Pending & Next Steps\n- Final commit'
          }
        }
        return null
      }
    })
    expect(round2.tierUsed).toBe('L2_anchored')
    expect(round2.archivePaths.length).toBeGreaterThanOrEqual(2)
    expect(round2.checkpointText).toContain('feat/w1-compact-watch')
    expect(round2.checkpointText).toContain('model-fabric-ratelimit-headers.ts')
  })

  it('falls back seamlessly to L0 0-token rule compaction when economy tier is disabled or fails', async () => {
    const longMsgs: ModelFabricIrMessage[] = [
      { role: 'user', parts: [{ kind: 'text', text: `Original constraint MUST-KEEP-001. ${'historical detail '.repeat(140)}` }] },
      { role: 'assistant', parts: [{ kind: 'text', text: `Reply 1. ${'analysis detail '.repeat(140)}` }] },
      { role: 'user', parts: [{ kind: 'text', text: 'Latest turn prompt.' }] }
    ]

    const disabledRes = await compactDirectContextThreeTier(longMsgs, {
      sessionId: 'sess-l0-disabled',
      modelId: 'local-8k',
      contextWindowTokens: 8_192,
      maxTokens: 500,
      enableL2EconomyCompaction: false,
      storageRoot: tempRoot,
      persistWatermark: false,
      archiveToDisk: false
    })
    expect(disabledRes.tierUsed).toBe('L0_fallback')
    expect(disabledRes.compactedMessages).toBeGreaterThan(0)
    const firstText = disabledRes.messages[0]?.parts[0]
    expect(firstText?.kind === 'text' && firstText.text.includes('MUST-KEEP-001')).toBe(true)

    const failedRunnerRes = await compactDirectContextThreeTier(longMsgs, {
      sessionId: 'sess-l0-error',
      modelId: 'local-8k',
      contextWindowTokens: 8_192,
      maxTokens: 500,
      economyRunner: async () => {
        throw new Error('economy tier unreachable')
      },
      storageRoot: tempRoot,
      persistWatermark: false,
      archiveToDisk: false
    })
    expect(failedRunnerRes.tierUsed).toBe('L0_fallback')
    expect(failedRunnerRes.compactedMessages).toBeGreaterThan(0)
  })

  it('finalizeSummary retires completed handles while keeping open handles and gapCandidates flags abbreviated paths', () => {
    const gaps = gapCandidates(
      'USER:\nMust keep `/Users/alice/repo/src/main/app.ts` untouched.\nBranch `fix/retry-loop` is still pending.',
      '## 1. Goal & Constraints\n- Work on `~/repo/src/main/app.ts`\n## 2. Completed Progress\n- None\n## 3. Modified Files & Hard Facts\n- None\n## 4. Pending & Next Steps\n- None'
    )
    const abbrev = gaps.find((g) => g.value === '/Users/alice/repo/src/main/app.ts')
    expect(abbrev?.abbreviated).toBe(true)
    expect(gaps.some((g) => g.value === 'fix/retry-loop')).toBe(true)

    const finalized = finalizeSummary(
      [
        '## 1. Goal & Constraints',
        '- Keep shipping',
        '## 2. Completed Progress',
        '- Merged `fix/old-done-branch` into main (completed)',
        '## 3. Modified Files & Hard Facts',
        '- None',
        '## 4. Pending & Next Steps',
        '- Finish `fix/still-open-branch`'
      ].join('\n'),
      {
        previousSummary:
          '## 3. Modified Files & Hard Facts\n- branch: `fix/old-done-branch`\n- branch: `fix/still-open-branch` (still pending)'
      }
    )
    expect(finalized).toContain('fix/still-open-branch')
    const factsSection = finalized.split('## 3. Modified Files & Hard Facts')[1]?.split('## 4.')[0] ?? ''
    expect(factsSection).not.toContain('fix/old-done-branch')
  })

  it('wires hard-fact conservation and 4-section anchored formatting into pelago-handoff-checkpoint', async () => {
    const ledger = {
      getHandoffCheckpoint: () => null,
      saveHandoffCheckpoint: vi.fn()
    } as never
    const resolved = await resolveSmartHandoffCheckpoint({
      sessionId: 'sess-handoff-w1',
      epoch: 'root',
      throughSequence: 42,
      isDelta: false,
      truncated: true,
      messageCount: 50,
      excerptText: 'Investigated `src/main/pelago-direct/pelago-direct-tool-clearing.ts` with error `TS2345` on branch `feat/w1-handoff`.',
      modifiedFiles: ['src/explicit.ts'],
      runner: async () => ({
        modelUsed: 'economy/flash',
        text: JSON.stringify({
          goals: ['Complete W1-01'],
          decisions: ['Use L1 watermark'],
          modifiedFiles: ['src/llm.ts'],
          openTodos: ['Run tests'],
          constraints: ['Keep Electron-free'],
          latestState: 'Ready for test'
        })
      }),
      ledger
    })
    expect(resolved).not.toBeNull()
    expect(resolved?.summary.modifiedFiles).toEqual([
      'src/explicit.ts',
      'src/llm.ts',
      'src/main/pelago-direct/pelago-direct-tool-clearing.ts'
    ])
    const anchored = formatAnchoredCheckpointForHandoff(
      resolved!.summary,
      'economy/flash',
      'Branch `feat/w1-handoff` hit `TS2345`.'
    )
    expect(anchored).toContain('## 1. Goal & Constraints')
    expect(anchored).toContain('## 3. Modified Files & Hard Facts')
    expect(anchored).toContain('feat/w1-handoff')
    expect(anchored).toContain('TS2345')
  })
})

describe('W1-01 real usage.inputTokens calibration anchor & anti-thrash state machine', () => {
  it('re-anchors estimates on real usage.inputTokens and resets wireRatio across tokenizer families', () => {
    expect(modelTokenizerFamily('claude-sonnet-4-5')).toBe('claude')
    expect(modelTokenizerFamily('gemini-2.5-pro')).toBe('gemini')
    expect(modelTokenizerFamily('gpt-5-mini')).toBe('openai')
    expect(isCrossModelFamily('gemini-2.5-pro', 'claude-sonnet-4-5')).toBe(true)
    expect(isCrossModelFamily('claude-sonnet-4-5', 'claude-haiku-4-5')).toBe(false)
    expect(wireToEstimateRatio(24_000, 12_000)).toBe(2)
    expect(wireToEstimateRatio(100_000, 10_000)).toBe(3) // clamped to max 3

    const msgs: ModelFabricIrMessage[] = [
      { role: 'user', parts: [{ kind: 'text', text: 'word '.repeat(4_000) }] },
      { role: 'assistant', parts: [{ kind: 'text', text: 'reply '.repeat(2_000) }] }
    ]
    let cal = createInitialCalibrationState(1_000)
    cal = recordMeasuredUsageCalibration(cal, {
      modelId: 'gemini-2.5-pro',
      usage: { inputTokens: 4_000, outputTokens: 200, cacheReadTokens: 1_000, cacheCreationTokens: 0 },
      messageCount: 2,
      estimatedTotalTokens: 10_000,
      now: 2_000
    })

    // Same model family: anchored on real 5,000 + small appended delta (far below naive heuristic over-count).
    const sameFam = estimateCalibratedContextTokens(cal, {
      modelId: 'gemini-2.5-flash',
      messages: [...msgs, { role: 'user', parts: [{ kind: 'text', text: 'Next short question.' }] }],
      overheadTokens: 1_000
    })
    expect(sameFam.anchored).toBe(true)
    expect(sameFam.crossModelFamily).toBe(false)
    expect(sameFam.effectiveTokens).toBeLessThan(sameFam.heuristicTokens)

    // Cross-family switch (Gemini -> Claude): resets wireRatio=1 and uses max(anchored, heuristic).
    const crossFam = estimateCalibratedContextTokens(cal, {
      modelId: 'claude-sonnet-4-5',
      messages: [...msgs, { role: 'user', parts: [{ kind: 'text', text: 'Switch to Claude.' }] }],
      overheadTokens: 1_000
    })
    expect(crossFam.crossModelFamily).toBe(true)
    expect(crossFam.wireRatio).toBe(1)
    expect(crossFam.effectiveTokens).toBe(Math.max(crossFam.heuristicTokens, 5_000))
  })

  it('runs verify -> suspended -> re-arm anti-thrash state machine without infinite compaction loops', () => {
    const windowTokens = 100_000
    const msgs: ModelFabricIrMessage[] = [{ role: 'user', parts: [{ kind: 'text', text: 'hello' }] }]
    let state = createInitialCalibrationState(1_000)

    // 1. After a compaction runs, state enters `verify`.
    state = markCompactionExecuted(state, 1, 2_000)
    expect(state.thrashPhase).toBe('verify')

    // 2. Real post-compaction usage is STILL 84,000 (84% >= 80% threshold) -> suspend instead of looping!
    state = recordMeasuredUsageCalibration(state, {
      modelId: 'claude-sonnet-4',
      usage: { inputTokens: 84_000, outputTokens: 100, cacheReadTokens: 0, cacheCreationTokens: 0 },
      messageCount: 1,
      now: 3_000
    })
    const d1 = decideDirectAutoCompaction(state, {
      modelId: 'claude-sonnet-4',
      messages: msgs,
      overheadTokens: 500,
      contextWindowTokens: windowTokens,
      thresholdPercent: 80,
      now: 3_100
    })
    expect(d1.shouldCompact).toBe(false)
    expect(d1.reason).toBe('thrash_suspended')
    expect(d1.nextState.thrashPhase).toBe('suspended')
    expect(d1.nextState.thrashSuspendedAtTokens).toBe(84_000)
    state = d1.nextState

    // 3. Small appended message (+500 tokens) stays suspended — zero thrashing!
    const d2 = decideDirectAutoCompaction(state, {
      modelId: 'claude-sonnet-4',
      messages: [...msgs, { role: 'user', parts: [{ kind: 'text', text: 'tiny follow-up' }] }],
      overheadTokens: 500,
      contextWindowTokens: windowTokens,
      thresholdPercent: 80,
      now: 4_000
    })
    expect(d2.shouldCompact).toBe(false)
    expect(d2.reason).toBe('thrash_suspended')
    expect(d2.nextState.thrashPhase).toBe('suspended')

    // 4. Meaningful context growth past re-arm threshold (+10% window => 94,000) re-arms auto-compaction!
    expect(thrashReArmThresholdTokens(windowTokens, 84_000)).toBe(94_000)
    const d3 = decideDirectAutoCompaction(state, {
      modelId: 'claude-sonnet-4',
      messages: [...msgs, { role: 'user', parts: [{ kind: 'text', text: 'x'.repeat(42_000) }] }],
      overheadTokens: 500,
      contextWindowTokens: windowTokens,
      thresholdPercent: 80,
      now: 5_000
    })
    expect(d3.shouldCompact).toBe(true)
    expect(d3.reason).toBe('thrash_rearmed_growth')
    expect(d3.nextState.thrashPhase).toBe('idle')

    // 5. Switching model family while suspended also re-arms immediately.
    const dFamily = decideDirectAutoCompaction(state, {
      modelId: 'gemini-2.5-pro',
      messages: msgs,
      overheadTokens: 500,
      contextWindowTokens: windowTokens,
      thresholdPercent: 80,
      now: 6_000
    })
    expect(dFamily.reason).toBe('thrash_rearmed_family_switch')
    expect(dFamily.nextState.thrashPhase).toBe('idle')
  })
})
