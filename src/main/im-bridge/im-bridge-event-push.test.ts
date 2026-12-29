import { describe, expect, it, vi } from 'vitest'
import { defaultImBridgeConfigFile } from '../../shared/im-bridge/im-bridge-schemas'
import type { ZtcEventEnvelope } from '../../shared/ztc-events/ztc-event-types'
import { classifyBuiltInImPush, ImBridgeEventPush } from './im-bridge-event-push'

function event(
  type: string,
  payload: Record<string, unknown> = {},
  result: Record<string, unknown> = {}
): ZtcEventEnvelope {
  return {
    eventId: 'e1',
    type,
    source: 'automation:7f3c',
    subject: '7f3c-internal-id',
    occurredAt: 1,
    correlationId: 'c1',
    rootKey: 'r1',
    depth: 0,
    payload,
    result
  }
}

describe('messages to the owner’s chat app', () => {
  it('says in the owner’s language which scheduled task failed and why', () => {
    const failed = event(
      'automation.failed',
      { automationId: '7f3c', automationName: '每日资讯简报' },
      { error: 'HTTP 502' }
    )
    expect(classifyBuiltInImPush(failed, [], { locale: 'zh' })).toEqual({
      toggle: 'failFastAlerts',
      severity: 'critical',
      title: '定时任务没有完成 · 每日资讯简报',
      body: '**原因**: HTTP 502'
    })
    expect(classifyBuiltInImPush(failed, [])?.title).toBe(
      'Scheduled task did not finish · 每日资讯简报'
    )
  })

  it('names the employee, never an internal number or an event code', () => {
    const push = classifyBuiltInImPush(event('bot.turn.failed', { botId: 'b1' }), [], {
      locale: 'zh',
      botName: (id) => (id === 'b1' ? '小林' : null)
    })
    expect(push).toMatchObject({ title: '小林没能回复', body: '**原因**: 没有说明原因。' })
    for (const type of ['delegation.failed', 'pipeline.run.failed', 'automation.failed']) {
      const unnamed = classifyBuiltInImPush(event(type), [], { locale: 'zh-Hant' })
      expect(`${unnamed?.title}${unnamed?.body}`).not.toMatch(/7f3c|\.failed/)
    }
  })

  it('tells of one failure once: the scheduled or delegated task speaks for its chat', () => {
    expect(classifyBuiltInImPush(event('bot.turn.failed', { automationHandled: true }))).toBeNull()
    expect(classifyBuiltInImPush(event('bot.turn.failed', { delegationHandled: true }))).toBeNull()
  })

  it('says Pelago’s own notes in the owner’s language too', () => {
    const push = classifyBuiltInImPush(
      event(
        'delegation.stalled',
        { title: '写周报' },
        { error: 'No progress for 30 minutes (timeout 30m).' }
      ),
      [],
      { locale: 'zh' }
    )
    expect(push?.body).toBe('**原因**: 已经 30 分钟没有进展（提醒时间为 30 分钟）。')
  })

  it('keeps the commands to answer a waiting workflow', () => {
    const push = classifyBuiltInImPush(
      event('pipeline.run.paused', {
        pausedReason: 'gate_escalated',
        runId: 'prun_1',
        pipelineName: '周报',
        prompt: '数字对不上，继续吗？'
      }),
      [],
      { locale: 'zh' }
    )
    expect(push?.title).toBe('工作流程在等你决定 · 周报')
    expect(push?.body).toContain('数字对不上，继续吗？')
    expect(push?.body).toContain('`/pipeline approve prun_1`')
    expect(push?.body).toContain('`/pipeline reject prun_1`')
  })

  it('removes secrets from the name and the reason', () => {
    const secret = ['tok', 'en', 'value', '1234567890'].join('-')
    const push = classifyBuiltInImPush(
      event('automation.failed', { automationName: `Use ${secret}` }, { error: `bad ${secret}` }),
      [secret]
    )
    expect(`${push?.title}${push?.body}`).not.toContain(secret)
  })

  it('sends in the language of the app', async () => {
    const config = defaultImBridgeConfigFile()
    config.feishu.enabled = true
    config.feishu.pairedOwner = { ownerUserId: 'o', dmChatId: 'dm', pairedAt: 1 }
    const deliverNotice = vi.fn(async () => undefined)
    let emit: ((sent: ZtcEventEnvelope) => void) | null = null
    const push = new ImBridgeEventPush({
      onEventEmitted: (listener) => {
        emit = listener
        return () => undefined
      },
      readConfig: async () => config,
      deliverNotice,
      collectSecrets: async () => [],
      getLocale: () => 'zh',
      botName: () => null
    })
    push.start()
    emit!(event('automation.failed', { automationName: '周报' }))
    await vi.waitFor(() => expect(deliverNotice).toHaveBeenCalledTimes(1))
    expect(deliverNotice).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'feishu', title: '定时任务没有完成 · 周报' })
    )
    push.dispose()
  })
})
