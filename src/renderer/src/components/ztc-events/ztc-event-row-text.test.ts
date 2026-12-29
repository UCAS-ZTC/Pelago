import { describe, expect, it } from 'vitest'
import { translateZh as t } from '@/i18n/catalog-translate.test-fixture'
import { dispatchErrorWords, dispatchSummaryWords } from './ztc-event-dispatch-words'
import { createInitialRuleDraft } from './ZtcEventRulePresets'
import {
  eventResultPreview,
  eventSourceName,
  eventTaskTitles,
  readableEventSubject
} from './ztc-event-row-text'

const ID = '84494a29-d524-49af-9752-988c1102ac42'
const TASK = 'D-b09f856e306c4816'
const none = new Map<string, { name: string }>()
const noTitles = new Map<string, string>()

describe('one line of the event history', () => {
  it('names the employee instead of showing an id', () => {
    const employees = new Map([[ID, { name: 'Chief' }]])
    expect(eventSourceName({ source: `bot:${ID}` }, employees, t)).toBe('Chief')
    expect(eventSourceName({ source: 'bot:removed' }, employees, t)).toBe('已不在的员工')
    expect(
      eventSourceName({ source: 'bot:removed', payload: { actor: { name: '小李' } } }, employees, t)
    ).toBe('小李')
    expect(eventSourceName({ source: 'git:pelago' }, employees, t)).toBe('pelago')
  })

  it('names the scheduled task or pipeline that ran, and says what else an event can come from', () => {
    const source = `automation:${ID}`
    expect(eventSourceName({ source, payload: { automationName: 'Morning list' } }, none, t)).toBe(
      'Morning list'
    )
    expect(
      eventSourceName({ source: `pipeline:${ID}`, payload: { pipelineName: 'Weekly report' } }, none, t)
    ).toBe('Weekly report')
    expect(eventSourceName({ source, payload: { automationName: 3 } }, none, t)).toBe('定时任务')
    expect(eventSourceName({ source: 'owner' }, none, t)).toBe('你')
    expect(eventSourceName({ source: 'local.webhook' }, none, t)).toBe('本机其他程序')
    expect(eventSourceName({ source: 'worker:term_1' }, none, t)).toBe('后台任务')
  })

  it('shows the title of a task instead of its number', () => {
    const assigned = {
      type: 'delegation.assigned',
      source: 'owner',
      subject: TASK,
      payload: { delegationId: TASK, title: '写本周周报' }
    }
    const reported = {
      type: 'delegation.reported',
      source: `bot:${ID}`,
      subject: TASK,
      payload: { delegationId: TASK }
    }
    const titles = eventTaskTitles([reported, assigned])
    expect(readableEventSubject(assigned, noTitles)).toBe('写本周周报')
    expect(readableEventSubject(reported, titles)).toBe('写本周周报')
    expect(readableEventSubject(reported, noTitles)).toBeNull()
  })

  it('leaves out subjects that are only an id or already named', () => {
    const at = (source: string, subject?: string, payload = {}) =>
      readableEventSubject({ source, payload, ...(subject ? { subject } : {}) }, noTitles)
    expect(at('local.webhook', ID)).toBeNull()
    expect(at('local.webhook')).toBeNull()
    expect(at('worker:term_ab12', 'ctx_9f')).toBeNull()
    expect(at('pr:o/r#1', 'o/r#1')).toBeNull()
    expect(at('local.webhook', 'nightly-report')).toBe('nightly-report')
    expect(at('owner', 'manual-test', { automationName: '手动测试' })).toBe('手动测试')
  })

  const preview = (result: unknown, type = 'local.webhook', payload = {}) =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored results can be anything.
    eventResultPreview({ type, source: 'x', payload, result: result as Record<string, unknown> }, t)

  it('says nothing where the event name already says it, never raw JSON', () => {
    expect(preview({ ok: true, status: 'accepted' }, 'delegation.accepted')).toBe('')
    expect(preview({ status: 'in_progress', delegationId: TASK }, 'delegation.assigned')).toBe('')
    expect(preview({ ok: true, status: 'in_progress', tier: 'frontier' })).toBe('')
    expect(preview({ status: 'failed', ok: false, reason: 'circuit_broken' }, 'worker.failed')).toBe('')
    expect(preview({})).toBe('')
    expect(preview(null)).toBe('')
  })

  it('shows the error first, then what was said', () => {
    expect(preview({ outcome: 'success', ok: true, outputPreview: '**Done.**' })).toBe('Done.')
    expect(preview({ error: '没有模型', outputPreview: 'partial' })).toBe('没有模型')
    expect(preview({ outputPreview: 'x'.repeat(500) }).length).toBeLessThanOrEqual(201)
  })

  it('never shows the code an employee stays silent with', () => {
    expect(preview({ ok: true, outputPreview: 'NO_REPLY' }, 'bot.turn.completed')).toBe(t('bots.chat.nothingToReport', 'Nothing to report'))
    expect(preview({ ok: true, outputPreview: '看过了。\nNO_REPLY' }, 'bot.turn.completed')).toBe('看过了。')
  })

  it('explains Pelago notes and program errors in the reader language', () => {
    expect(preview({ reason: 'No progress for 30 minutes (timeout 30m).' }, 'delegation.stalled')).toBe(
      '已经 30 分钟没有进展（提醒时间为 30 分钟）。'
    )
    expect(preview({ error: 'connect ECONNREFUSED 127.0.0.1:9' })).not.toContain('ECONNREFUSED')
    expect(preview({ error: 'upstream_stream_reset: closed' })).not.toContain('upstream')
    // A person's own words that mention a timeout stay as written.
    expect(preview({ error: '等待审批 timeout 了' })).toBe('等待审批 timeout 了')
  })

  it('says which step a workflow finished and what it cost', () => {
    expect(preview({ ok: true, nodeTitle: '写初稿', iteration: 1 }, 'pipeline.step.completed')).toBe('写初稿')
    expect(preview({ ok: true, costUsd: 0.00872 }, 'pipeline.run.completed')).toBe('大约花了 $0.0087')
    expect(preview({ ok: true, costUsd: 1.234 }, 'pipeline.run.completed')).toBe('大约花了 $1.23')
    expect(preview({ ok: true, costUsd: 0 }, 'pipeline.run.completed')).toBe('')
  })

  it('says what to do when a rule runs something that was deleted', () => {
    expect(dispatchErrorWords('Automation not found.', t)).toBe('那个定时任务已经不在了。请在规则里换一个。')
    expect(dispatchErrorWords('Pipeline not found: pipe_1', t)).toBe('那个工作流程已经不在了。请在规则里换一个。')
  })

  it('shows results of other programs as short facts', () => {
    expect(preview({ score: 91, status: 'ok' })).toBe('得分 91')
    expect(preview({ step: 'ep-1', value: 94.2, runId: 'r1' })).toBe('step: ep-1 \u00b7 value: 94.2')
    expect(preview({ ok: false, checksCount: 3 }, 'local.pr.checks_finished')).toBe('有检查没通过。')
    expect(preview({ ok: true, total: 3 }, 'delegation.batch.completed')).toBe('这一批共 3 个任务')
  })

  it('says why a rule held back, for records with and without the longer reason', () => {
    for (const summary of [
      'cooldown_active (30000ms)',
      'cooldown_active (30000ms): this rule already ran for the same subject less than 30 s ago, so it did nothing this time.'
    ]) {
      expect(dispatchSummaryWords(summary, t)).toBe(
        '这条规则不到 30 秒前刚运行过，所以这次没有执行。如果仍要执行，请点“重新执行”。'
      )
    }
  })

  it('says in plain words that a card has no chart', () => {
    expect(dispatchErrorWords('Card "brief" has no chart yet. `pelago bot card patch` adds one.', t)).toContain(
      '还没有图表'
    )
  })

  it('starts a new rule with a wait of 30 seconds and keeps the wait of a saved one', () => {
    expect(createInitialRuleDraft(null, 'ada', t).cooldownMs).toBe(30_000)
    const saved = { ...createInitialRuleDraft(null, 'ada', t), id: 'r', cooldownMs: 0 }
    expect(createInitialRuleDraft(saved as never, 'ada', t).cooldownMs).toBe(0)
  })
})
