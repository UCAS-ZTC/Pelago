// @vitest-environment happy-dom
// The second round says why the work was sent back, in the language of the window, from what the check found.
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TranslationScopeContext } from '@/i18n/use-translate'
import en from '../../../../shared/i18n/pelago-en.json'
import zh from '../../../../shared/i18n/pelago-zh.json'
import { createOrcaI18n } from '../../../../shared/i18n/orca-i18n-instance'
import type {
  PelagoPipelineRun,
  PelagoPipelineStepExecution
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoRunStepTimeline } from './PelagoRunStepTimeline'
import { formatPipelineRunReportMarkdown } from './pelago-pipeline-run-export'
import { quotedFactsWords } from './pelago-quoted-facts-words'

const { i18n, translate } = createOrcaI18n({ loadCatalog: () => undefined, englishResources: en })
i18n.addResourceBundle('zh', 'translation', zh)
void i18n.changeLanguage('zh')

const ZH_WINDOW = { t: translate, intlLocale: 'zh-CN' }
const CLAIM = '营业额比 11 月增长 81.5%。'
const REASON = 'Grounding gate missed: groundingRate 0.80 < 1.00; ungroundedCount 1 > 0'
const MACHINE_WORDS = /grounding|ungrounded|grounded|the claim says|Ungrounded claims/i

const step = (patch: Partial<PelagoPipelineStepExecution>): PelagoPipelineStepExecution =>
  ({
    stepExecId: 's1',
    runId: 'run-1',
    nodeId: 'extract',
    nodeTitle: '摘录要点',
    nodeKind: 'agent_step',
    iteration: 1,
    status: 'completed',
    executionMode: 'direct_http',
    costUsd: 0,
    startedAt: 1_000,
    finishedAt: 2_000,
    artifactIds: [],
    ...patch
  }) as PelagoPipelineStepExecution

const failedCheck = step({
  stepExecId: 'g1',
  nodeId: 'check',
  nodeTitle: '逐条核对原文',
  nodeKind: 'gate_step',
  status: 'failed',
  startedAt: 2_000,
  feedback: REASON,
  errorMessage: REASON,
  output: { passed: false, reason: REASON },
  gateResult: {
    gateKind: 'grounding',
    passed: false,
    reason: REASON,
    reasonCode: 'grounding_failed',
    reasonParams: { detail: REASON.slice('Grounding gate missed: '.length) },
    ungroundedTexts: [CLAIM],
    numberMismatches: [
      { claimText: CLAIM, claimNumber: '81.5%', sourceNumber: '18.5%', kind: 'number' }
    ] as never,
    evaluatedAt: 2_000
  }
})
const secondRound = step({
  stepExecId: 's2',
  iteration: 2,
  startedAt: 3_000,
  feedback: `${REASON}  Ungrounded claims to fix: ${CLAIM} (the claim says "81.5%", the source says "18.5%")`
})

function show(steps: PelagoPipelineStepExecution[]): string {
  const { container } = render(
    <TranslationScopeContext.Provider value={ZH_WINDOW}>
      <PelagoRunStepTimeline steps={steps} bots={[]} onInspectEvidence={vi.fn()} />
    </TranslationScopeContext.Provider>
  )
  expect(screen.getByText('退回重做的原因：')).toBeTruthy()
  return container.querySelector('[data-pelago-rework-reason]')?.textContent ?? ''
}

afterEach(cleanup)

describe('why a step was sent back', () => {
  it('is said from the check that sent it back, with the claim and its difference', () => {
    const words = show([step({}), failedCheck, secondRound])
    expect(words).toContain('出处核对没有通过：5 条里有 1 条和原文对不上')
    expect(words).toContain(CLAIM)
    expect(words).toContain('陈述写的是 81.5%，原文写的是 18.5%')
    expect(words.split(CLAIM)).toHaveLength(2)
    expect(words).not.toMatch(MACHINE_WORDS)
  })

  it('is readable when the check itself is not on record', () => {
    const words = show([secondRound])
    expect(words).toContain('5 条里有 1 条和原文对不上')
    expect(words).toContain('陈述写的是 81.5%，原文写的是 18.5%')
    expect(words).not.toMatch(MACHINE_WORDS)
  })

  it('keeps the words of a reviewer', () => {
    const feedback = '检查未通过：结论没有写负责人 JSON condition evaluated to false.'
    expect(show([step({ iteration: 2, feedback })])).toBe('退回重做的原因： 结论没有写负责人')
  })
})

describe('facts and the report for a reader', () => {
  const facts = `摘录要点 (1/2 grounded)\n- [要点] 热饮占 62%。\n- [要点] [ungrounded: the claim says "81.5%", the source says "18.5%"] ${CLAIM}\n- [kpi] [ungrounded] 新开三家店。`

  it('says which facts are not in the source', () => {
    expect(quotedFactsWords(facts, translate)).toBe(
      `摘录要点 · 2 条里有 1 条在原文中找到\n- [要点] 热饮占 62%。\n- [要点] [原文里没有] ${CLAIM}（陈述写的是 81.5%，原文写的是 18.5%）\n- [原文里没有] 新开三家店。`
    )
  })

  it('exports the same words, and the raw record only as JSON', () => {
    const run = {
      runId: 'run-1',
      pipelineName: '月度简报',
      status: 'failed',
      input: {},
      totalCostUsd: 0,
      createdAt: 1_000,
      errorMessage: `Gate "逐条核对原文" failed: ${REASON}`
    } as PelagoPipelineRun
    const report = formatPipelineRunReportMarkdown(
      run,
      [step({ output: { summary: facts } }), failedCheck],
      [],
      translate
    )
    expect(report).toContain('5 条里有 1 条和原文对不上')
    expect(report).toContain('[原文里没有]')
    expect(report.replace('Gate (`grounding`)', '')).not.toMatch(MACHINE_WORDS)
  })
})
