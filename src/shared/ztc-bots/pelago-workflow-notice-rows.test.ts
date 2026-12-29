// The two rows of a workflow in a chat: what a client gets of them, and what one without the card reads.
import { describe, expect, it } from 'vitest'
import { structuredAgentSessionStatusBlock } from '../agent-session/view/structured-agent-session-status-block'
import {
  WORKFLOW_DRAFT_FRAME_KIND,
  WORKFLOW_REPORT_FRAME_KIND,
  workflowDraftRowText,
  workflowReportRowText,
  type PelagoWorkflowRunReport
} from './pelago-workflow-notice-rows'
import { workflowTimeWords } from './pelago-workflow-time-words'

const block = (kind: string, data: unknown, truncated = false) =>
  structuredAgentSessionStatusBlock({
    kind: 'status',
    text: 'words',
    presentation: 'turn-notice',
    providerFrame: { provider: 'orca', kind, payload: { head: JSON.stringify(data), byteLength: 1, digest: 'd', truncated } }
  })
const report: PelagoWorkflowRunReport = {
  runId: 'r',
  pipelineId: 'p',
  name: '门店日报',
  outcome: 'failed',
  trial: false,
  result: null,
  problem: 'no connection',
  files: ['D:\\out\\a.docx'],
  toolsUsed: [
    { kind: 'mcp', name: 'shop', operation: 'list_orders', calls: 3, failed: 1 },
    { kind: 'built_in', name: 'read_file', operation: null, calls: 9, failed: 0 }
  ],
  endedAt: 1
}

describe('rows of a workflow in its chat', () => {
  it('reach a client as named fields, and stay a plain line when they cannot be read', () => {
    const notice = { pipelineId: 'p', revision: 2, name: '门店日报' }
    expect(block(WORKFLOW_DRAFT_FRAME_KIND, notice)).toEqual({ type: 'text', text: 'words', presentation: 'turn-notice', workflowDraft: notice })
    expect(block(WORKFLOW_REPORT_FRAME_KIND, report)).toMatchObject({ workflowReport: report })
    const cut = block(WORKFLOW_DRAFT_FRAME_KIND, notice, true)
    expect(cut.workflowDraft).toBeUndefined()
    expect(cut.providerFrame).toBeDefined()
  })

  it('say it in words where there is no card, without the built-in tools', () => {
    expect(workflowDraftRowText({ pipelineId: 'p', revision: 1, name: 'A' }, 'en')).toContain('not switched on until you confirm')
    expect(workflowReportRowText(report, 'zh')).toBe(
      '工作流程「门店日报」没有完成。\n原因：no connection\n文件：D:\\out\\a.docx\n用到的工具：shop / list_orders 3 次（1 次失败）'
    )
  })
})

describe('words that speak of a time', () => {
  it.each(['每天早报', '每周简报', '每个工作日', '每3天', '每两小时', '每隔一周', '早上 9 点', '晚上八点', '工作日9:00', '周一到周五', '定时检查', 'every day', 'Every Monday', 'daily brief', 'at 9 am', 'at 17:30', '每週報告', '每個工作日'])(
    '%s',
    (text) => expect(workflowTimeWords([text])).not.toBeNull()
  )
  it.each(['店面标语', '每一步都要检查', '每个人写一条', '3 点结论', '昨天到今天的新闻', 'look at 9 shops', 'everyday words', '每条一句话'])(
    'not: %s',
    (text) => expect(workflowTimeWords([text])).toBeNull()
  )
})
