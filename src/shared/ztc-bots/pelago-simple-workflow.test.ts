// Unit tests for the pure simple-workflow AST builder across all options, locales, and security fences.
import { describe, expect, it } from 'vitest'
import { validatePipelineAstStructure } from './pelago-pipeline-ast-checks'
import type { PelagoPipelineNode } from './pelago-pipeline-contract'
import { extractPipelineInputVariables } from './pelago-pipeline-input-vars'
import {
  PelagoPipelineScheduleSchema,
  PelagoPipelineSequenceNodeSchema
} from './pelago-pipeline-node-schema'
import { analyzePipelineSecurityScope } from './pelago-pipeline-security-scope'
import {
  buildSimpleWorkflowDefinition,
  type SimpleWorkflowBuildInput
} from './pelago-simple-workflow'

function walkNodes(node: PelagoPipelineNode, visit: (n: PelagoPipelineNode) => void): void {
  visit(node)
  if (node.kind === 'sequence') {
    node.steps.forEach((child) => walkNodes(child, visit))
  } else if (node.kind === 'loop') {
    node.body.forEach((child) => walkNodes(child, visit))
  } else if (node.kind === 'parallel') {
    node.branches.forEach((child) => walkNodes(child, visit))
  } else if (node.kind === 'branch') {
    node.thenSteps.forEach((child) => walkNodes(child, visit))
    node.elseSteps?.forEach((child) => walkNodes(child, visit))
  }
}

function assertStrictlySafeSimpleAst(root: PelagoPipelineNode, defaultState: Record<string, unknown>, id: string): void {
  const parsed = PelagoPipelineSequenceNodeSchema.safeParse(root)
  expect(parsed.success, parsed.success ? '' : parsed.error.message).toBe(true)
  expect(validatePipelineAstStructure(root as never, defaultState, id)).toBeNull()

  const scope = analyzePipelineSecurityScope([], root, id)
  expect(scope.hasShell).toBe(false)
  expect(scope.hasWriteFile).toBe(false)
  expect(scope.hasIm).toBe(false)
  expect(scope.hasRemote).toBe(false)
  expect(scope.hasSubpipeline).toBe(false)

  walkNodes(root, (node) => {
    expect(['sequence', 'agent_step', 'loop', 'gate_step']).toContain(node.kind)
    if (node.kind === 'gate_step') {
      expect(['json_path', 'human_approval']).toContain(node.gate.kind)
    }
    if (node.kind === 'agent_step') {
      for (const sink of node.sinks ?? []) {
        expect(sink.kind).toBe('upsert_card')
        if (sink.kind === 'upsert_card') {
          expect(sink.shared).toBe(true)
        }
      }
    }
  })
}

describe('pelago-simple-workflow', () => {
  it('builds a plain multi-step workflow with previous-step handoff, derived titles, and Home card sink', () => {
    const built = buildSimpleWorkflowDefinition({
      pipelineId: 'pipe_plain001',
      name: '每周竞品简报',
      description: '先收集资料，再汇总成简报',
      ownerBotId: 'bot-chief',
      locale: 'zh',
      showOnHome: true,
      steps: [
        {
          employeeBotId: 'bot-wang',
          employeeName: '小王',
          task: '整理本周竞品官网更新要点'
        },
        {
          employeeBotId: 'bot-li',
          employeeName: '小李',
          title: '汇总发首页',
          task: '根据收集的内容写三点结论'
        }
      ]
    })

    assertStrictlySafeSimpleAst(built.rootNode, built.defaultState, built.pipelineId)
    expect(built.rootNode.steps).toHaveLength(2)
    const step1 = built.rootNode.steps[0]!
    const step2 = built.rootNode.steps[1]!
    expect(step1.kind).toBe('agent_step')
    expect(step2.kind).toBe('agent_step')
    if (step1.kind === 'agent_step' && step2.kind === 'agent_step') {
      expect(step1.outputMode).toBe('text')
      expect(step1.title.length).toBeGreaterThan(0)
      expect(step1.promptTemplate).not.toContain('{{steps.')
      expect(step1.sinks).toBeUndefined()

      expect(step2.outputMode).toBe('text')
      expect(step2.title).toBe('汇总发首页')
      expect(step2.promptTemplate).toContain('上一步的结果')
      expect(step2.promptTemplate).toContain('{{steps.step-1.summary}}')
      expect(step2.sinks).toHaveLength(1)
      expect(step2.sinks?.[0]).toMatchObject({
        kind: 'upsert_card',
        shared: true,
        titleTemplate: '每周竞品简报',
        markdownTemplate: '{{steps.step-2.summary}}'
      })
    }

    const noHome = buildSimpleWorkflowDefinition({
      pipelineId: 'pipe_plain002',
      name: 'No Home',
      ownerBotId: 'bot-chief',
      showOnHome: false,
      steps: [{ employeeBotId: 'bot-wang', employeeName: '小王', task: 'Draft note' }]
    })
    assertStrictlySafeSimpleAst(noHome.rootNode, noHome.defaultState, noHome.pipelineId)
    expect(noHome.cardId).toBeNull()
    const only = noHome.rootNode.steps[0]!
    if (only.kind === 'agent_step') {
      expect(only.sinks).toBeUndefined()
    }
  })

  it('builds a review loop with rework context, JSON checker, escalation/use_last, and post-loop Home publish', () => {
    const built = buildSimpleWorkflowDefinition({
      pipelineId: 'pipe_slogan01',
      name: '标语制作流程',
      ownerBotId: 'bot-chief',
      locale: 'zh',
      showOnHome: true,
      questions: ['店名', '卖点'],
      steps: [
        {
          employeeBotId: 'bot-wang',
          employeeName: '小王',
          task: '写一句朗朗上口的店面标语',
          review: {
            employeeBotId: 'bot-li',
            employeeName: '小李',
            criteria: '不超过 15 个字，必须包含店名',
            maxRounds: 3,
            ifStillFailing: 'ask_owner'
          }
        }
      ]
    })

    assertStrictlySafeSimpleAst(built.rootNode, built.defaultState, built.pipelineId)
    expect(built.defaultState).toEqual({ 店名: '', 卖点: '' })
    const inputVars = extractPipelineInputVariables(built.rootNode, built.defaultState)
    expect(inputVars.map((v) => v.key)).toEqual(['店名', '卖点'])

    // Loop first, then publish-home step AFTER the loop so failed drafts never hit Home.
    expect(built.rootNode.steps).toHaveLength(2)
    const loop = built.rootNode.steps[0]!
    const publish = built.rootNode.steps[1]!
    expect(loop.kind).toBe('loop')
    expect(publish.kind).toBe('agent_step')
    if (loop.kind === 'loop') {
      expect(loop.maxIterations).toBe(3)
      expect(loop.injectFeedback).toBe(true)
      expect(loop.onExhausted).toBe('escalate')
      expect(loop.body).toHaveLength(3)

      const [worker, reviewer, gate] = loop.body
      expect(worker?.kind).toBe('agent_step')
      expect(reviewer?.kind).toBe('agent_step')
      expect(gate?.kind).toBe('gate_step')
      if (worker?.kind === 'agent_step') {
        expect(worker.outputMode).toBe('text')
        expect(worker.promptTemplate).toContain('{{input.店名}}')
        expect(worker.promptTemplate).toContain('{{input.卖点}}')
        expect(worker.promptTemplate).toContain('{{steps.step-1.summary}}')
        expect(worker.promptTemplate).toContain('{{loop.feedback}}')
        expect(worker.sinks).toBeUndefined()
      }
      if (reviewer?.kind === 'agent_step') {
        expect(reviewer.outputMode).toBe('json')
        expect(reviewer.promptTemplate).toContain('{{steps.step-1.summary}}')
        expect(reviewer.promptTemplate).toContain('{{input.店名}}')
        expect(reviewer.promptTemplate).toContain('逐条核对，字数要数清楚')
        expect(reviewer.promptTemplate).toContain('只回答 JSON')
      }
      if (gate?.kind === 'gate_step') {
        expect(gate.onFail).toBe('loop_continue')
        expect(gate.gate).toEqual({
          kind: 'json_path',
          condition: { path: 'steps.step-1-review.passed', op: '=', value: true },
          requiredKeys: ['steps.step-1-review.passed']
        })
        expect(gate.feedbackTemplate).toContain('{{steps.step-1-review.feedback}}')
      }
    }
    if (publish.kind === 'agent_step') {
      expect(publish.id).toBe('publish-home')
      expect(publish.sinks?.[0]).toMatchObject({
        kind: 'upsert_card',
        shared: true,
        markdownTemplate: '{{steps.step-1.summary}}'
      })
    }

    // use_last maps to accept_last
    const useLast = buildSimpleWorkflowDefinition({
      pipelineId: 'pipe_slogan02',
      name: '快速标语',
      ownerBotId: 'bot-chief',
      showOnHome: false,
      steps: [
        {
          employeeBotId: 'bot-wang',
          employeeName: '小王',
          task: '写标语',
          review: {
            employeeBotId: 'bot-li',
            employeeName: '小李',
            criteria: '清晰好记',
            maxRounds: 2,
            ifStillFailing: 'use_last'
          }
        }
      ]
    })
    assertStrictlySafeSimpleAst(useLast.rootNode, useLast.defaultState, useLast.pipelineId)
    expect(useLast.rootNode.steps[0]?.kind).toBe('loop')
    if (useLast.rootNode.steps[0]?.kind === 'loop') {
      expect(useLast.rootNode.steps[0].onExhausted).toBe('accept_last')
      expect(useLast.rootNode.steps[0].maxIterations).toBe(2)
    }
  })

  it('builds human_approval gates for ask_owner_after and validates 5-field cron schedules', () => {
    const built = buildSimpleWorkflowDefinition({
      pipelineId: 'pipe_approve01',
      name: '工作日早报审批',
      ownerBotId: 'bot-chief',
      locale: 'zh',
      showOnHome: true,
      schedule: '0 9 * * 1-5',
      timezone: 'Asia/Shanghai',
      steps: [
        {
          employeeBotId: 'bot-wang',
          employeeName: '小王',
          task: '整理今日早报草稿',
          askOwnerAfter: true
        }
      ]
    })

    assertStrictlySafeSimpleAst(built.rootNode, built.defaultState, built.pipelineId)
    expect(built.schedule).toEqual({
      enabled: true,
      cron: '0 9 * * 1-5',
      timezone: 'Asia/Shanghai',
      skipIfRunning: true
    })
    expect(PelagoPipelineScheduleSchema.safeParse(built.schedule).success).toBe(true)

    expect(built.rootNode.steps.map((s) => s.kind)).toEqual(['agent_step', 'gate_step', 'agent_step'])
    const gate = built.rootNode.steps[1]!
    if (gate.kind === 'gate_step') {
      expect(gate.onFail).toBe('pause')
      expect(gate.gate.kind).toBe('human_approval')
      if (gate.gate.kind === 'human_approval') {
        expect(gate.gate.promptTemplate).toContain('{{steps.step-1.summary}}')
      }
    }

    expect(() =>
      buildSimpleWorkflowDefinition({
        pipelineId: 'pipe_badcron',
        name: 'Bad Cron',
        ownerBotId: 'bot-chief',
        schedule: 'not-a-cron',
        steps: [{ employeeBotId: 'b1', employeeName: 'A', task: 'Do work' }]
      })
    ).toThrow(/Invalid schedule/i)
  })

  it('renders localized prompts cleanly in zh, zh-Hant, and en and enforces bounds', () => {
    const base = (locale: 'zh' | 'zh-Hant' | 'en'): SimpleWorkflowBuildInput => ({
      pipelineId: `pipe_loc_${locale.replace('-', '_')}`,
      name: `Workflow ${locale}`,
      ownerBotId: 'bot-chief',
      locale,
      questions: ['Brand'],
      steps: [
        {
          employeeBotId: 'b1',
          employeeName: 'Alice',
          task: 'Draft headline',
          review: { employeeBotId: 'b2', employeeName: 'Bob', criteria: 'Under 10 words' },
          askOwnerAfter: true
        },
        {
          employeeBotId: 'b2',
          employeeName: 'Bob',
          task: 'Polish final copy'
        }
      ]
    })

    const zh = buildSimpleWorkflowDefinition(base('zh'))
    const zhHant = buildSimpleWorkflowDefinition(base('zh-Hant'))
    const en = buildSimpleWorkflowDefinition(base('en'))

    for (const built of [zh, zhHant, en]) {
      assertStrictlySafeSimpleAst(built.rootNode, built.defaultState, built.pipelineId)
    }

    const dump = (b: ReturnType<typeof buildSimpleWorkflowDefinition>) => JSON.stringify(b.rootNode)
    expect(dump(zh)).toContain('老板填写的内容')
    expect(dump(zh)).toContain('上一步的结果')
    expect(dump(zh)).toContain('检查标准')
    expect(dump(zh)).toContain('逐条核对，字数要数清楚')

    expect(dump(zhHant)).toContain('老闆填寫的內容')
    expect(dump(zhHant)).toContain('上一步的結果')
    expect(dump(zhHant)).toContain('檢查標準')
    expect(dump(zhHant)).toContain('逐條核對，字數要數清楚')

    expect(dump(en)).toContain('Owner inputs:')
    expect(dump(en)).toContain('Result from the previous step:')
    expect(dump(en)).toContain('Check criteria:')
    expect(dump(en)).toContain('count characters or words carefully')

    expect(() =>
      buildSimpleWorkflowDefinition({
        pipelineId: 'pipe_q5',
        name: 'Too many questions',
        ownerBotId: 'b1',
        questions: ['a', 'b', 'c', 'd', 'e'],
        steps: [{ employeeBotId: 'b1', employeeName: 'Alice', task: 'Work' }]
      })
    ).toThrow(/At most 4 questions/i)
  })
})
