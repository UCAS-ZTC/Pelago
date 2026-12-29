import { describe, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../shared/ztc-bots/pelago-pipeline-contract'
import { formatImStatusReply } from './im-bridge-command-format'
import type { ImSlashCommand } from './im-bridge-inbound-types'
import { handleImPipelineCommand, type ImPipelineCommandDeps } from './im-bridge-pipeline-command'
import { imReplyWords } from './im-bridge-reply-words'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a reply reads only these fields.
const run = {
  runId: 'prun_1',
  pipelineId: 'p1',
  pipelineName: '周报',
  status: 'input-required',
  pausedReason: 'gate_escalated',
  errorMessage: null,
  totalCostUsd: 0.0123
} as PelagoPipelineRun

const deps: ImPipelineCommandDeps = {
  listPipelines: async () => [
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a reply reads only these fields.
    {
      pipelineId: 'p1',
      name: '周报',
      enabled: true,
      schedule: { enabled: true, cron: '0 9 * * 1' }
    } as PelagoPipelineDefinition
  ],
  listRuns: async () => [run],
  getRun: async (id) => (id === 'prun_1' ? run : null),
  startRun: async () => run,
  pauseRun: async () => run,
  resumeRun: async () => run,
  decideGate: async () => run,
  cancelRun: async () => run
}
const command = (text: string): ImSlashCommand => ({
  name: 'pipeline',
  args: text.split(' '),
  rawArgs: text
})
const reply = async (text: string): Promise<string> =>
  (await handleImPipelineCommand(deps, command(text), imReplyWords('zh'))).replyText

describe('answers to commands in the chat app', () => {
  it('lists workflows without time codes or state codes', async () => {
    const text = await reply('list')
    expect(text).toContain('**周报** (已开启 · 定时运行)')
    expect(text).toContain('周报 · 等你决定 · $0.0123')
    expect(text).not.toMatch(/0 9 \* \* 1|input-required|gate_escalated/)
  })

  it('answers every workflow command in the reader’s language', async () => {
    expect(await reply('status prun_1')).toContain('状态: 等你决定')
    expect(await reply('approve prun_1')).toBe('已批准 prun_1。')
    expect(await reply('reject prun_1')).toBe('已驳回 prun_1。')
    expect(await reply('status nope')).toBe('没有找到这次运行：nope')
    expect(await reply('what')).toMatch(/^用法：/)
  })

  it('says what each employee is doing', () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a reply reads only these fields.
    const bots = [
      { id: 'a', name: '小林', agent: 'pelago-direct', chatSessionId: 's1', paused: false },
      { id: 'b', name: '小王', agent: 'pelago-direct', paused: true }
    ] as Bot[]
    const text = formatImStatusReply({
      bots,
      activeDelegations: 1,
      pendingApprovalCount: 2,
      isBotSessionWorking: () => true,
      degraded: false,
      words: imReplyWords('zh')
    })
    expect(text).toContain('2 名员工 · 1 项任务进行中 · 2 项等你审批')
    expect(text).toContain('**小林** — 正在做事')
    expect(text).toContain('**小王** — 已暂停')
  })
})
