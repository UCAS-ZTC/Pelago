import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import zh from '../../../shared/i18n/pelago-zh.json'
import zhHant from '../../../shared/i18n/pelago-zh-Hant.json'
import { failureTriageRule } from '../../../shared/ztc-events/pelago-failure-triage'
import type { ZtcEventRuleUpsertInput } from './ztc-events-store'
import {
  FAILURE_TRIAGE_WORDINGS,
  refreshShippedRulesOnStartup
} from './ztc-event-default-triage'
import { ZtcEventEngine } from './ztc-event-engine'
import { TransientChatFailureTracker, turnFailureOwner } from './ztc-event-failure-facts'
import { inProcessZtcEvents } from './ztc-events-ops'
import { ZtcEventsStore } from './ztc-events-store'

const RULE_ID = 'pelago-playbook-failure-triage'
const bot = (id: string, name: string) => ({ id, name, agent: 'pelago-direct', paused: false }) as Bot
const BOTS = [bot('writer', 'X 运营专员'), bot('other', '科研助理'), bot('system', '系统控制专员')]

/** The rule as v0.1.38 wrote it in Chinese. */
function oldRule(botId: string, extra: Partial<ZtcEventRuleUpsertInput> = {}): ZtcEventRuleUpsertInput {
  return {
    id: RULE_ID,
    name: '例程与 Worker 故障自动排查',
    description: '当任意例程或后台 Worker 失败时，自动唤醒指定员工分析根因。',
    eventTypes: ['automation.failed', 'worker.failed'],
    matchMode: 'first',
    maxDepth: 4,
    cooldownMs: 10_000,
    routes: [
      {
        id: 'triage-failure',
        name: '失败后立即唤醒排查员工',
        action: {
          kind: 'wake_bot',
          botId,
          promptTemplate:
            '例程或后台 Worker 执行失败（{{event.type}}），返回值：{{result}}。请快速定位原因并给出修复建议。'
        }
      }
    ],
    ...extra
  }
}

describe('default failure triage rule', () => {
  let dir: string
  let store: ZtcEventsStore
  let engine: ZtcEventEngine
  let woken: string[]

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'ztc-triage-'))
    store = ZtcEventsStore.open(join(dir, 'events.sqlite'))
    woken = []
    engine = new ZtcEventEngine({
      store: () => inProcessZtcEvents(() => store),
      botCards: { upsert: async () => ({}) as never, patchPoint: async () => ({}) as never },
      wakeBot: async ({ botId }) => {
        woken.push(botId)
        return `woke ${botId}`
      },
      runAutomation: async (id) => id,
      runCommand: async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false }),
      notifyChanged: () => {}
    })
  })

  afterEach(() => {
    engine.dispose()
    store.dispose()
    rmSync(dir, { recursive: true, force: true })
  })

  const refresh = () => refreshShippedRulesOnStartup(engine, async () => true, () => BOTS)
  const target = () => {
    const action = store.getRule(RULE_ID)?.routes[0]?.action
    return action?.kind === 'wake_bot' ? action.botId : null
  }
  const turnFailed = (botId: string, sessionId: string, error: string) =>
    engine.emit({
      type: 'bot.turn.failed',
      source: `bot:${botId}`,
      subject: sessionId,
      actorBotId: botId,
      payload: { botId, sessionId },
      result: { error }
    })

  it('sends an untouched old rule to the employee who fits and adds failed replies', async () => {
    store.upsertRule(oldRule('writer'), 1_000)
    // A wake that already happened also writes to the rule, which is not an edit.
    store.recordRuleOutcome(RULE_ID, true, 2_000)
    await refresh()
    expect(target()).toBe('system')
    expect(store.getRule(RULE_ID)).toMatchObject({
      name: '出错时叫员工来查',
      enabled: true,
      eventTypes: ['automation.failed', 'worker.failed', 'bot.turn.failed']
    })
    await turnFailed('writer', 's1', 'HTTP 502')
    expect(woken).toEqual(['system'])
    const refreshed = store.getRule(RULE_ID)
    await refresh()
    expect(store.getRule(RULE_ID)).toEqual(refreshed && { ...refreshed })
  })

  it('gives a rule with another target today\u2019s words and leaves its target and settings alone', async () => {
    store.upsertRule(oldRule('writer'), 1_000)
    store.upsertRule(oldRule('other', { cooldownMs: 60_000, enabled: false }), 2_000)
    await refresh()
    expect(store.getRule(RULE_ID)).toMatchObject({
      name: '出错时叫员工来查',
      // It still listens to tasks only, so it must not promise more.
      description: '定时任务或后台任务出错时，叫指定的员工来查原因。',
      eventTypes: ['automation.failed', 'worker.failed'],
      cooldownMs: 60_000,
      enabled: false,
      routes: [
        {
          name: '叫员工来查',
          action: { botId: 'other', promptTemplate: '有件事出错了。请查明原因，并提出修复建议。' }
        }
      ]
    })
  })

  it('never changes words the owner wrote', async () => {
    const own = oldRule('other')
    const route = own.routes[0]!
    const edits: ZtcEventRuleUpsertInput[] = [
      oldRule('writer', { name: '我的规则' }),
      oldRule('writer', { description: '出错就叫他' })
    ]
    for (const edit of edits) {
      store.upsertRule(oldRule('writer'), 1_000)
      const saved = store.upsertRule(edit, 2_000)
      await refresh()
      expect(store.getRule(RULE_ID)).toEqual(saved)
      store.deleteRule(RULE_ID)
    }
    store.upsertRule({
      ...own,
      routes: [{ ...route, action: { kind: 'wake_bot', botId: 'other', promptTemplate: '先看 {{result}}' } }]
    })
    await refresh()
    expect(store.getRule(RULE_ID)?.routes[0]?.action).toMatchObject({ promptTemplate: '先看 {{result}}' })
  })

  it('gives the other ready-made rules today\u2019s words, except one that stopped itself', async () => {
    const pr = {
      id: 'pelago-playbook-pr-checks',
      name: 'PR CI 检查失败自动提醒',
      description: '当本地监控到 PR CI 检查未通过时，自动唤醒指定员工查看日志并给出修复思路。',
      eventTypes: ['local.pr.checks_finished'],
      routes: [
        {
          id: 'pr-ci-fail',
          name: 'CI 失败时唤醒审查员工',
          action: {
            kind: 'wake_bot' as const,
            botId: 'other',
            promptTemplate: '检测到 PR 检查失败（{{subject}}），详情：{{result}}。请分析失败日志并协助修复。'
          }
        }
      ]
    }
    store.upsertRule(pr)
    store.upsertRule({ ...pr, id: 'stopped' })
    for (let failure = 0; failure < 5; failure += 1) {
      store.recordRuleOutcome('stopped', false)
    }
    expect(store.getRule('stopped')?.circuitBroken).toBe(true)
    await refresh()
    expect(store.getRule(pr.id)).toMatchObject({
      name: '代码检查没通过时叫员工来看',
      routes: [{ name: '叫员工来看' }]
    })
    expect(store.getRule('stopped')).toMatchObject({ circuitBroken: true, name: pr.name })
  })

  it('keeps a switched-off rule off and makes no rule where there is none', async () => {
    await refresh()
    expect(store.listRules()).toEqual([])
    store.upsertRule(oldRule('writer', { enabled: false }), 1_000)
    await refresh()
    expect(store.getRule(RULE_ID)?.enabled).toBe(false)
    expect(target()).toBe('system')
  })

  it('gives a v0.1.39 rule the longer wait and leaves its target alone', async () => {
    store.upsertRule({ ...failureTriageRule('other', FAILURE_TRIAGE_WORDINGS.zh.now), cooldownMs: 10_000 }, 1_000)
    await refresh()
    expect(target()).toBe('other')
    expect(store.getRule(RULE_ID)?.cooldownMs).toBe(600_000)
  })

  it('wakes once for one cause, however many chats it breaks', async () => {
    store.upsertRule(failureTriageRule('system', FAILURE_TRIAGE_WORDINGS.zh.now))
    await turnFailed('writer', 's1', 'HTTP 502 from model service (request 8f31a)')
    await turnFailed('writer', 's2', 'HTTP 502 from model service (request 77c20)')
    await turnFailed('other', 's3', 'HTTP 502 from model service (request 19bd4)')
    await engine.emit({
      type: 'automation.failed',
      source: 'automation:a',
      subject: 'a',
      result: { error: 'HTTP 502 from model service (request 5)' }
    })
    expect(woken).toEqual(['system'])
    await turnFailed('writer', 's4', 'The disk is full')
    expect(woken).toEqual(['system', 'system'])
  })

  it('never wakes the triage employee for their own failure, even after the owner picks another one', async () => {
    const rule = failureTriageRule('writer', FAILURE_TRIAGE_WORDINGS.zh.now)
    const route = rule.routes[0]!
    // The editor changes only the action; the condition still names the first choice.
    store.upsertRule({
      ...rule,
      routes: [{ ...route, action: { kind: 'wake_bot', botId: 'system', promptTemplate: 'Look' } }]
    })
    const own = await turnFailed('system', 's1', 'HTTP 502')
    expect(own.dispatches[0]).toMatchObject({ status: 'skipped', summary: 'own_failure' })
    await engine.emit({ type: 'worker.failed', source: 'worker:w', subject: 'w', actorBotId: 'system' })
    expect(woken).toEqual([])
  })

  it('uses the wording of the current catalogs', () => {
    for (const [locale, catalog] of [['zh', zh], ['zh-Hant', zhHant]] as const) {
      const scenarios = catalog.ztc.commandCenter.guide.scenarios
      expect(FAILURE_TRIAGE_WORDINGS[locale].now).toEqual({
        name: scenarios.failureRuleName,
        description: scenarios.failureRuleDesc,
        routeName: scenarios.failureRouteName,
        prompt: scenarios.failurePrompt
      })
    }
  })

  it('upgrades saved default failure rules with transientHandled filtering without touching user-edited rules', async () => {
    // Saved default rule from before transientHandled was added (3-clause when, 600s cooldown).
    const preTransientRule: ZtcEventRuleUpsertInput = {
      ...failureTriageRule('other', FAILURE_TRIAGE_WORDINGS.zh.now),
      routes: [
        {
          id: 'triage-failure',
          name: FAILURE_TRIAGE_WORDINGS.zh.now.routeName,
          when: {
            all: [
              { path: 'payload.delegationHandled', op: '!exists' },
              { path: 'payload.automationHandled', op: '!exists' },
              { path: 'payload.botId', op: '!=', value: 'other' }
            ]
          },
          action: {
            kind: 'wake_bot',
            botId: 'other',
            promptTemplate: FAILURE_TRIAGE_WORDINGS.zh.now.prompt
          }
        }
      ]
    }
    store.upsertRule(preTransientRule, 1_000)
    await refresh()
    const upgraded = store.getRule(RULE_ID)
    expect(upgraded?.routes[0]?.when).toEqual(
      failureTriageRule('other', FAILURE_TRIAGE_WORDINGS.zh.now).routes[0]!.when
    )
    expect(target()).toBe('other')
    // Second refresh is a no-op.
    await refresh()
    expect(store.getRule(RULE_ID)).toEqual(upgraded)

    // User-edited rules (custom cooldown, custom when, custom name) are left untouched.
    const customEdits: ZtcEventRuleUpsertInput[] = [
      { ...preTransientRule, cooldownMs: 45_000 },
      { ...preTransientRule, name: '我的故障排查' },
      {
        ...preTransientRule,
        routes: [{ ...preTransientRule.routes[0]!, when: { path: 'payload.botId', op: '!=', value: 'other' } }]
      }
    ]
    for (const edited of customEdits) {
      store.deleteRule(RULE_ID)
      const saved = store.upsertRule(edited, 2_000)
      await refresh()
      expect(store.getRule(RULE_ID)).toEqual(saved)
    }
  })

  it('records occasional transient user-chat failures without waking triage, then wakes on the 3rd within 30 minutes', async () => {
    store.upsertRule(failureTriageRule('system', FAILURE_TRIAGE_WORDINGS.zh.now))
    const tracker = new TransientChatFailureTracker()
    const runtime = { listAutomationRuns: () => [] }
    const emitUserTransient = (error: string, now: number) =>
      engine.emit({
        type: 'bot.turn.failed',
        source: 'bot:writer',
        subject: 's-home',
        actorBotId: 'writer',
        occurredAt: now,
        payload: {
          botId: 'writer',
          sessionId: 's-home',
          ...turnFailureOwner(runtime, {
            sessionId: 's-home',
            failed: true,
            delegated: false,
            homeChatId: 's-home',
            botId: 'writer',
            error,
            userInitiated: true,
            transientTracker: tracker,
            now
          })
        },
        result: { error }
      })

    await emitUserTransient('upstream_stream_reset: closed', 1_000)
    await emitUserTransient('HTTP 503 Service Unavailable', 60_000)
    expect(woken).toEqual([])
    expect(store.listEvents({ type: 'bot.turn.failed' })).toHaveLength(2)

    // 3rd transient error within 30 min wakes triage as usual.
    await emitUserTransient('upstream_timeout: timed out', 120_000)
    expect(woken).toEqual(['system'])
    expect(store.listEvents({ type: 'bot.turn.failed' })).toHaveLength(3)

    // Scheduled automation failures keep waking triage immediately.
    await engine.emit({
      type: 'automation.failed',
      source: 'automation:a1',
      subject: 'a1',
      occurredAt: 180_000,
      payload: { automationId: 'a1' },
      result: { error: 'HTTP 502 Bad Gateway' }
    })
    expect(woken).toEqual(['system', 'system'])
  })
})
