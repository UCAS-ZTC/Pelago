import { describe, expect, it } from 'vitest'
import type { PelagoPipelineSequenceNode } from './pelago-pipeline-contract'
import {
  fillNewPipelineStepDefaultTitles,
  findPipelineNodePromptById,
  isDefaultPipelineStepTitle,
  resolvePipelineStepDisplayTitle,
  summarizePipelineStepPrompt
} from './pelago-pipeline-step-title'

describe('pelago-pipeline-step-title', () => {
  it('recognizes unmodified default step titles across locales and preserves custom names', () => {
    expect(isDefaultPipelineStepTitle('')).toBe(true)
    expect(isDefaultPipelineStepTitle('   ')).toBe(true)
    expect(isDefaultPipelineStepTitle('Step 1')).toBe(true)
    expect(isDefaultPipelineStepTitle('step 12')).toBe(true)
    expect(isDefaultPipelineStepTitle('步骤 1')).toBe(true)
    expect(isDefaultPipelineStepTitle('步骤2')).toBe(true)
    expect(isDefaultPipelineStepTitle('步驟 3')).toBe(true)

    expect(isDefaultPipelineStepTitle('整理日报')).toBe(false)
    expect(isDefaultPipelineStepTitle('Draft Report')).toBe(false)
    expect(isDefaultPipelineStepTitle('Step 1: Gather metrics')).toBe(false)
  })

  it('derives short Chinese (~12 chars) and English (~6 words) summaries stripped of newlines, vars, and Markdown', () => {
    expect(summarizePipelineStepPrompt('检查表格里的合计对不对')).toBe('检查表格里的合计对不对')
    expect(summarizePipelineStepPrompt('检查今天所有门店的销售报表并标出异常订单')).toBe(
      '检查今天所有门店的销售报…'
    )
    expect(
      summarizePipelineStepPrompt(
        '## 每日复盘\n- 汇总 {{input.topic}} 的数据\n- 标出 **异常** 项 `v2`'
      )
    ).toBe('每日复盘 汇总 的数据…')
    expect(
      summarizePipelineStepPrompt(
        '> 1. **Review** [the weekly sales report](https://example.com) for `errors` and highlight every store with declining revenue {{prev.summary}}'
      )
    ).toBe('Review the weekly sales report for…')
    expect(summarizePipelineStepPrompt('Summarize the daily news.')).toBe(
      'Summarize the daily news'
    )
    expect(summarizePipelineStepPrompt('   {{prev.summary}}\n{{input.topic}}  ')).toBe('')
  })

  it('resolves display title using prompt only when unnamed, falling back to Step N when prompt is empty', () => {
    expect(
      resolvePipelineStepDisplayTitle({
        title: '步骤 1',
        prompt: '汇总今天收到的客户反馈并分类'
      })
    ).toBe('汇总今天收到的客户反馈并…')
    expect(
      resolvePipelineStepDisplayTitle({
        title: '自定义步骤名',
        prompt: '汇总今天收到的客户反馈并分类'
      })
    ).toBe('自定义步骤名')
    expect(
      resolvePipelineStepDisplayTitle({
        title: '步骤 2',
        prompt: '   '
      })
    ).toBe('步骤 2')
    expect(
      resolvePipelineStepDisplayTitle({
        title: '',
        prompt: '{{prev.summary}}',
        fallbackTitle: '步骤 3'
      })
    ).toBe('步骤 3')
  })

  it('fills default titles only for newly created or cleared steps and leaves existing saved steps untouched', () => {
    const root: PelagoPipelineSequenceNode = {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 'saved-1',
          kind: 'agent_step',
          title: '步骤 1',
          botTarget: '$chief',
          promptTemplate: '汇总今天的客户反馈'
        },
        {
          id: 'new-2',
          kind: 'agent_step',
          title: '步骤 2',
          botTarget: '$chief',
          promptTemplate: '把反馈整理成三点发给老板'
        },
        {
          id: 'new-custom',
          kind: 'agent_step',
          title: '最终审稿',
          botTarget: '$chief',
          promptTemplate: '检查语气和错别字'
        },
        {
          id: 'new-empty',
          kind: 'agent_step',
          title: '',
          botTarget: '$chief',
          promptTemplate: '{{prev.summary}}'
        }
      ]
    }
    const resolved = fillNewPipelineStepDefaultTitles(
      root,
      new Set(['root', 'saved-1']),
      (n) => `步骤 ${n}`
    )
    expect(resolved.steps[0]!.title).toBe('步骤 1')
    expect(resolved.steps[1]!.title).toBe('把反馈整理成三点发给老板')
    expect(resolved.steps[2]!.title).toBe('最终审稿')
    expect(resolved.steps[3]!.title).toBe('步骤 4')
    expect(findPipelineNodePromptById(root, 'new-2')).toBe('把反馈整理成三点发给老板')
  })
})
