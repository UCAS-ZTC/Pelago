import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  evaluateZtcCondition,
  extractZtcStructuredResult,
  readZtcEventPath
} from '../../../shared/ztc-events/ztc-event-matcher'
import { ZtcCardsStore } from '../ztc-cards/ztc-cards-store'
import { inProcessZtcCards } from '../ztc-cards/ztc-cards-ops'
import { ZtcEventEngine } from './ztc-event-engine'
import { inProcessZtcEvents } from './ztc-events-ops'
import { ZtcEventsStore } from './ztc-events-store'

describe('ZtcEventEngine & matcher invariants', () => {
  const dirs: string[] = []
  const disposables: { dispose: () => void }[] = []

  function setupHarness() {
    const dir = mkdtempSync(join(tmpdir(), 'ztc-events-test-'))
    dirs.push(dir)
    const eventsStore = ZtcEventsStore.open(join(dir, 'events.sqlite'))
    const cardsStore = ZtcCardsStore.open(join(dir, 'cards.sqlite'))
    disposables.push(eventsStore, cardsStore)
    const woken: { botId: string; prompt: string }[] = []
    const ranCommands: { command: string; env?: Record<string, string> }[] = []
    const cardsRemote = inProcessZtcCards(() => cardsStore)
    const engine = new ZtcEventEngine({
      store: () => inProcessZtcEvents(() => eventsStore),
      botCards: {
        upsert: (input) => cardsRemote.upsert(input),
        patchPoint: (input) => cardsRemote.patchPoint(input)
      },
      wakeBot: async ({ botId, prompt }) => {
        woken.push({ botId, prompt })
        return `woke ${botId}`
      },
      runAutomation: async (id) => `ran ${id}`,
      runCommand: async ({ command, env }) => {
        ranCommands.push({ command, env })
        return { exitCode: 0, stdout: '{"ok":true}', stderr: '', timedOut: false }
      },
      notifyChanged: () => {}
    })
    return { engine, eventsStore, cardsStore, woken, ranCommands }
  }

  afterEach(() => {
    while (disposables.length > 0) {
      disposables.pop()?.dispose()
    }
    while (dirs.length > 0) {
      rmSync(dirs.pop()!, { recursive: true, force: true })
    }
  })

  it('reports retained and filtered event counts independently of the latest 50 entries', async () => {
    const { engine } = setupHarness()
    for (let i = 0; i < 55; i++) {
      await engine.emit({ type: i < 3 ? 'first' : 'other', source: 'test' })
    }
    const page = await engine.listEventPage({ limit: 50 })
    expect(page.events).toHaveLength(50)
    expect(page.total).toBe(55)
    expect((await engine.listEventPage({ type: 'first', limit: 1 })).total).toBe(3)
    expect(await engine.listEventPage({ type: 'none' })).toEqual({ events: [], total: 0 })
  })

  it('says when each rule last did something, not when it let an event pass', async () => {
    const { engine } = setupHarness()
    expect(await engine.latestRuleRuns()).toEqual({})
    const rule = (id: string, value: number) => ({
      id,
      name: id,
      enabled: true,
      eventTypes: ['x.scored'],
      cooldownMs: 0,
      routes: [{ id: 'r', name: 'r', when: { path: 'result.score', op: '<' as const, value }, action: { kind: 'wake_bot' as const, botId: 'b', promptTemplate: 'Look.' } }]
    })
    await engine.upsertRule(rule('often', 90))
    await engine.upsertRule(rule('seldom', 10))
    const before = Date.now()
    await engine.emit({ type: 'x.scored', source: 'test', result: { score: 50 } })
    const runs = await engine.latestRuleRuns()
    expect(Object.keys(runs)).toEqual(['often'])
    expect(runs.often).toMatchObject({ ok: true })
    expect(runs.often!.at).toBeGreaterThanOrEqual(before)
  })

  it('extracts trailing orca-result JSON blocks and blocks prototype path traversal', () => {
    const text = [
      'Early output:',
      '```orca-result',
      '{"score": 50}',
      '```',
      'Final:',
      '```orca-result',
      '{"status": "passed", "score": 96.5, "tags": ["nightly"]}',
      '```'
    ].join('\n')
    expect(extractZtcStructuredResult(text)).toEqual({
      status: 'passed',
      score: 96.5,
      tags: ['nightly']
    })

    const sampleEvent = {
      eventId: 'e1',
      type: 'automation.completed',
      source: 'test',
      occurredAt: 1_000,
      correlationId: 'e1',
      rootKey: 'k1',
      depth: 0,
      payload: {},
      result: { score: 96.5 }
    }
    expect(readZtcEventPath(sampleEvent, 'result.__proto__.toString')).toBeUndefined()
    expect(readZtcEventPath(sampleEvent, 'result.constructor')).toBeUndefined()
    expect(
      evaluateZtcCondition({ all: [{ path: 'result.score', op: '>=', value: 95 }] }, sampleEvent)
    ).toBe(true)
  })

  it('routes conditionally by return value to specific bots and patches cards at 0 LLM cost', async () => {
    const { engine, cardsStore, woken } = setupHarness()
    cardsStore.upsert({
      cardId: 'eval-curve',
      ownerBotId: 'shared',
      title: 'Eval Curve',
      blocks: [
        {
          type: 'chart',
          id: 'acc',
          chartType: 'line',
          series: [{ id: 'score', name: 'Score', points: [] }]
        }
      ]
    })

    await engine.upsertRule({
      id: 'eval-router',
      name: 'Eval Return Router',
      eventTypes: ['automation.completed'],
      matchMode: 'all',
      routes: [
        {
          id: 'patch-chart',
          name: 'Append score to chart',
          action: {
            kind: 'patch_card',
            cardId: 'eval-curve',
            shared: true,
            seriesId: 'score',
            xTemplate: '{{payload.runId}}',
            yPath: 'result.score',
            detailMarkdownTemplate: 'Status: **{{result.status}}**'
          }
        },
        {
          id: 'wake-debugger',
          name: 'Wake Debugger on low score',
          when: { path: 'result.score', op: '<', value: 90 },
          action: {
            kind: 'wake_bot',
            botId: 'debugger-bot',
            promptTemplate: 'Investigate regression: score={{result.score}}'
          }
        },
        {
          id: 'wake-publisher',
          name: 'Wake Publisher on high score',
          when: { path: 'result.score', op: '>=', value: 90 },
          action: {
            kind: 'wake_bot',
            botId: 'publisher-bot',
            promptTemplate: 'Publish checkpoint: score={{result.score}}'
          }
        }
      ]
    })

    const out = await engine.emit({
      type: 'automation.completed',
      source: 'automation:nightly',
      payload: { runId: 'run-42' },
      result: { status: 'regression', score: 82.5 }
    })

    expect(out.dispatches.map((d) => [d.routeId, d.status])).toEqual([
      ['patch-chart', 'ok'],
      ['wake-debugger', 'ok']
    ])
    expect(woken).toHaveLength(1)
    expect(woken[0]?.botId).toBe('debugger-bot')
    expect(woken[0]?.prompt).toContain('score=82.5')

    const updatedCard = cardsStore.get('shared', 'eval-curve')
    const chart = updatedCard?.blocks[0]
    expect(chart?.type).toBe('chart')
    if (chart?.type === 'chart') {
      expect(chart.series[0]?.points[0]?.x).toBe('run-42')
      expect(chart.series[0]?.points[0]?.y).toBe(82.5)
      expect(chart.series[0]?.points[0]?.drillDown?.markdown).toContain('regression')
    }
  })

  it('enforces maxDepth, cycle detection, cooldown, and circuit-breaker governance', async () => {
    const { engine, eventsStore } = setupHarness()
    await engine.upsertRule({
      id: 'loop-rule',
      name: 'Self Loop Guard Test',
      eventTypes: ['ping'],
      maxDepth: 2,
      routes: [
        {
          id: 're-emit',
          name: 'Re-emit ping',
          action: { kind: 'emit_event', eventType: 'ping' }
        }
      ]
    })

    const res = await engine.emit({ type: 'ping', source: 'test', subject: 's1' })
    const trace = await engine.getTrace(res.event.correlationId)
    // Depth 0 fires once, depth 1 hits cycle guard in same correlationId (never infinite loops).
    expect(trace.events).toHaveLength(2)
    expect(
      trace.dispatches.some((d) => d.status === 'skipped' && d.summary === 'cycle_detected')
    ).toBe(true)

    // Circuit breaker trips after 3 consecutive failures.
    await engine.upsertRule({
      id: 'failing-rule',
      name: 'Failing Patch',
      eventTypes: ['boom'],
      routes: [
        {
          id: 'bad-patch',
          name: 'Patch missing card',
          action: {
            kind: 'patch_card',
            cardId: 'does-not-exist',
            shared: true,
            seriesId: 's',
            xTemplate: 'x',
            yPath: 'result.v'
          }
        }
      ]
    })
    for (let i = 0; i < 4; i += 1) {
      await engine.emit({ type: 'boom', source: 'test', subject: `s-${i}`, result: { v: i } })
    }
    const brokenRule = eventsStore.getRule('failing-rule')
    expect(brokenRule?.failureCount).toBe(3)
    expect(brokenRule?.circuitBroken).toBe(true)
  })

  it('shell-quotes run_command interpolations, blocks ReDoS, and rejects non-numeric patch_card values', async () => {
    const { engine, cardsStore, ranCommands } = setupHarness()
    const evil = 'a; rm -rf /; $(whoami)'
    const sampleEvent = {
      eventId: 'e-sec',
      type: 'local.webhook',
      source: 'test',
      occurredAt: 1_000,
      correlationId: 'e-sec',
      rootKey: 'k-sec',
      depth: 0,
      payload: { tag: '007' },
      result: { input: evil, empty: '', flag: true }
    }
    // Nested quantifier regex is rejected instead of hanging the event loop.
    expect(
      evaluateZtcCondition({ path: 'result.input', op: 'matches', value: '(a+)+$' }, sampleEvent)
    ).toBe(false)
    // Leading-zero strings must not coerce to numbers under `=`.
    expect(evaluateZtcCondition({ path: 'payload.tag', op: '=', value: 7 }, sampleEvent)).toBe(
      false
    )

    cardsStore.upsert({
      cardId: 'metrics',
      ownerBotId: 'shared',
      title: 'Metrics',
      blocks: [
        {
          type: 'chart',
          id: 'c1',
          chartType: 'line',
          series: [{ id: 's1', name: 'S1', points: [] }]
        }
      ]
    })
    await engine.upsertRule({
      id: 'sec-rule',
      name: 'Security Checks',
      eventTypes: ['local.webhook'],
      routes: [
        {
          id: 'shell-route',
          name: 'Echo quoted',
          action: { kind: 'run_command', command: 'echo {{result.input}}' }
        },
        {
          id: 'empty-y-route',
          name: 'Reject empty y',
          action: {
            kind: 'patch_card',
            cardId: 'metrics',
            shared: true,
            seriesId: 's1',
            xTemplate: 'p1',
            yPath: 'result.empty'
          }
        },
        {
          id: 'bool-y-route',
          name: 'Reject bool y',
          action: {
            kind: 'patch_card',
            cardId: 'metrics',
            shared: true,
            seriesId: 's1',
            xTemplate: 'p2',
            yPath: 'result.flag'
          }
        }
      ]
    })

    const out = await engine.emit({
      type: 'local.webhook',
      source: 'local.webhook',
      result: { input: evil, empty: '', flag: true }
    })
    expect(ranCommands).toHaveLength(1)
    expect(ranCommands[0]?.command).not.toBe(`echo ${evil}`)
    expect(ranCommands[0]?.env?.ORCA_EVENT_TYPE).toBe('local.webhook')
    expect(out.dispatches.find((d) => d.routeId === 'empty-y-route')?.status).toBe('failed')
    expect(out.dispatches.find((d) => d.routeId === 'bool-y-route')?.status).toBe('failed')
  })

  it('preserves cooldown on non-matching events and shares explicit returns across turn & automation consumers', async () => {
    const { engine, woken } = setupHarness()
    await engine.upsertRule({
      id: 'cooldown-rule',
      name: 'Only Low Score',
      eventTypes: ['automation.completed'],
      cooldownMs: 60_000,
      routes: [
        {
          id: 'low-only',
          name: 'Wake on score < 50',
          when: { path: 'result.score', op: '<', value: 50 },
          action: { kind: 'wake_bot', botId: 'bot-a', promptTemplate: 'low={{result.score}}' }
        }
      ]
    })

    // Non-matching event must NOT burn the cooldown window.
    await engine.emit({
      type: 'automation.completed',
      source: 'auto:1',
      subject: 's1',
      result: { score: 95 }
    })
    expect(woken).toHaveLength(0)

    const matched = await engine.emit({
      type: 'automation.completed',
      source: 'auto:1',
      subject: 's1',
      result: { score: 20 }
    })
    expect(matched.dispatches[0]?.status).toBe('ok')
    expect(woken).toHaveLength(1)

    // Both `turn` and `automation` consumers receive the same Tier 1 explicit return once each.
    engine.setExplicitReturn('sess-1', { score: 42 })
    expect(engine.takeExplicitReturn('sess-1', 'turn')).toEqual({ score: 42 })
    expect(engine.takeExplicitReturn('sess-1', 'turn')).toBeNull()
    expect(engine.takeExplicitReturn(['sess-1', 'run-1'], 'automation')).toEqual({ score: 42 })
    expect(engine.takeExplicitReturn(['sess-1', 'run-1'], 'automation')).toBeNull()
  })
})
