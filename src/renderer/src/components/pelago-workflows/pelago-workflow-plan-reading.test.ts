// What a reader gets out of a schedule, a saved workflow, a change and a run's tool count.
import { describe, expect, it } from 'vitest'
import { translate as t } from '@/i18n/i18n'
import { PELAGO_PIPELINE_BLUEPRINTS } from '@/components/pelago-pipelines/pelago-pipeline-blueprints'
import { workflowCheckReason } from '@/components/pelago-pipelines/pelago-workflow-check-reason'
import type {
  PelagoPipelineNode,
  PelagoPipelineSequenceNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoWorkflowToolUse } from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { changesOfDraft, comparePlans } from './pelago-workflow-plan-changes'
import { planOfDefinition } from './pelago-workflow-plan-of-definition'
import { workflowWhenWords } from './pelago-workflow-plan-words'
import { toolUseLines, toolUsesOfStep, toolsNotUsed } from './pelago-workflow-tool-use'
import { ADA, BEN, draft, plan, savedDefinition } from './workflow-plan.test-fixture'

const bots = [ADA, BEN]
const zh = { t, intlLocale: 'zh-CN' }
const when = (cron: string): string =>
  workflowWhenWords({ cron, timezone: null }, { t, intlLocale: 'de' })

describe('when a workflow runs', () => {
  it('says rhythms aloud and never shows a time expression', () => {
    expect(when('0 9 * * 1-5')).toBe('Every workday at 9:00')
    expect(when('30 8,18 * * *')).toBe('Every day at 8:30 und 18:30')
    expect(when('0 10 1 * *')).toBe('On day 1 of every month at 10:00')
    expect(when('0 9 * * 1,3')).toBe('Every Montag und Mittwoch at 9:00')
    expect(when('0 9 * * 7')).toBe('Every Sonntag at 9:00')
    expect(when('5 * * * *')).toBe('Every hour, 5 minutes past')
    expect(when('@daily')).toMatch(/^Every day at /)
  })

  it('names the next time for a rhythm without a sentence of its own', () => {
    const words = when('*/20 9-17 * 3 2')
    expect(words).toContain('next: ')
    expect(words).not.toContain('*')
  })

  it('names the zone of another place, and says that no schedule means by hand', () => {
    const other =
      Intl.DateTimeFormat().resolvedOptions().timeZone === 'Asia/Tokyo'
        ? 'Asia/Dubai'
        : 'Asia/Tokyo'
    expect(workflowWhenWords({ cron: '0 9 * * *', timezone: other }, zh)).toContain(other)
    expect(workflowWhenWords(null, zh)).toBe('Only when you start it yourself')
  })
})

describe('a saved workflow as a plan', () => {
  it('gives back what the workflow was made from', () => {
    const { plan: read, complete } = planOfDefinition(savedDefinition(), { bots, t })
    expect(complete).toBe(true)
    expect(read.steps.map((step) => [step.title, step.employeeName, step.task])).toEqual([
      ['Find news', 'Ada', 'Look up the news.'],
      ['Write report', 'Ben', 'Write 300 words.']
    ])
    expect(read.steps[1]?.review).toMatchObject({
      employeeName: 'Ada',
      criteria: 'Links work',
      maxRounds: 3
    })
    expect(read.steps[1]?.askOwnerAfter).toBe(true)
    expect(read).toMatchObject({
      goal: 'A short report on the coffee trade',
      questions: ['Topic of the day'],
      showOnHome: true,
      schedule: { cron: '0 9 * * 1-5', timezone: null }
    })
  })

  it('lists the main steps of every ready-made template without placeholders', () => {
    for (const blueprint of PELAGO_PIPELINE_BLUEPRINTS) {
      const rootNode = blueprint.buildRootNode({}, t)
      const { plan: read } = planOfDefinition(savedDefinition({ rootNode }), { bots, t })
      expect(read.steps.length, blueprint.id).toBeGreaterThan(0)
      expect(JSON.stringify(read.steps), blueprint.id).not.toContain('{{')
      expect(
        read.steps.every((step) => step.title && step.employeeName),
        blueprint.id
      ).toBe(true)
    }
  })

  it('says so when there is more to a workflow than its steps can tell', () => {
    const step: PelagoPipelineNode = {
      id: 'a',
      kind: 'agent_step',
      title: 'Write a plan',
      botTarget: 'gone',
      promptTemplate: 'Write.'
    }
    const rootNode: PelagoPipelineSequenceNode = {
      id: 'root',
      kind: 'sequence',
      steps: [
        {
          id: 'b',
          kind: 'branch',
          title: 'Risk is high',
          when: { path: 'prev.risk', op: '=', value: 'high' },
          thenSteps: [step]
        }
      ]
    }
    const read = planOfDefinition(savedDefinition({ rootNode, schedule: null }), { bots, t })
    expect(read.complete).toBe(false)
    expect(read.plan.steps[0]?.how).toContain('Risk is high')
    expect(read.plan.steps[0]?.employeeName).toBe('An employee who is no longer here')
    expect(read.plan.schedule).toBeNull()
  })
})

describe('templates after "auto" came to mean "with tools"', () => {
  it('has no step left whose way of working is up to the host', () => {
    const modes = (node: PelagoPipelineNode): unknown[] =>
      node.kind === 'agent_step'
        ? [node.executionMode]
        : node.kind === 'sequence'
          ? node.steps.flatMap(modes)
          : node.kind === 'parallel'
            ? node.branches.flatMap(modes)
            : node.kind === 'loop'
              ? node.body.flatMap(modes)
              : node.kind === 'branch'
                ? [...node.thenSteps, ...(node.elseSteps ?? [])].flatMap(modes)
                : []
    for (const blueprint of PELAGO_PIPELINE_BLUEPRINTS) {
      for (const mode of modes(blueprint.buildRootNode({}, t))) {
        expect(['direct_http', 'delegation'], blueprint.id).toContain(mode)
      }
    }
  })
})

describe('what a change does', () => {
  it('marks a changed, a new and a dropped step and the old time', () => {
    const now = plan()
    const [first, second] = now.steps
    const next = plan({
      steps: [
        { ...first!, task: 'Look up news of the week.' },
        { ...second!, title: 'Translate it', task: 'Translate.' },
        { ...second!, title: 'Send it', task: 'Send.' }
      ],
      schedule: { cron: '0 8 * * 1-5', timezone: null }
    })
    const changes = comparePlans(next, now)
    expect(changes.steps).toEqual(['changed', 'changed', 'new'])
    expect(changes.removed).toEqual([])
    expect(changes.before).toEqual({ schedule: now.schedule })
    expect(comparePlans(now, now)).toEqual({ steps: ['same', 'same'], removed: [], before: null })
    expect(comparePlans(plan({ steps: [first!] }), now).removed).toEqual(['Write report'])
  })

  it('compares two definitions with each other, so that other wording is no change', () => {
    expect(changesOfDraft(draft(), savedDefinition(), { bots, t }).steps).toEqual(['same', 'same'])
  })
})

describe('tools a run used', () => {
  const use = (overrides: Partial<PelagoWorkflowToolUse>): PelagoWorkflowToolUse => ({
    kind: 'mcp',
    name: 'shop',
    operation: 'list_orders',
    calls: 1,
    failed: 0,
    firstAt: 1,
    lastAt: 2,
    lastError: null,
    ...overrides
  })

  it('counts by tool, the own ones first and the built-in ones by what they are for', () => {
    const lines = toolUseLines(
      [
        use({ kind: 'built_in', name: 'web_search', operation: null, calls: 2 }),
        use({ kind: 'built_in', name: 'web_fetch', operation: null, calls: 3 }),
        use({ kind: 'built_in', name: 'delegation_report', operation: null }),
        use({ calls: 2 }),
        use({ operation: 'add_record', calls: 1, failed: 1, lastError: 'no access' })
      ],
      t
    )
    expect(lines.map((line) => [line.name, line.calls, line.failed, line.lastError])).toEqual([
      ['shop', 3, 1, 'no access'],
      ['Look things up online', 5, 0, null]
    ])
  })

  it('tells "called nothing" from "not counted"', () => {
    const step = { stepExecId: 's1' }
    expect(toolUsesOfStep(step)).toBeNull()
    expect(toolUsesOfStep({ ...step, toolUses: null } as never)).toBeNull()
    expect(toolUsesOfStep({ ...step, toolUses: [] } as never)).toEqual([])
    expect(toolUsesOfStep({ ...step, toolUses: [use({})] } as never)).toHaveLength(1)
  })

  it('finds a tool that had to be used and never was, also when each call failed', () => {
    const node = {
      id: 'count',
      kind: 'agent_step',
      title: 'Count',
      botTarget: 'ada',
      promptTemplate: 'Count.',
      mustUseTools: [{ kind: 'mcp', name: 'my.shop', operations: ['list_orders'] }]
    } as PelagoPipelineNode
    expect(toolsNotUsed(node, 'count', [])).toHaveLength(1)
    expect(
      toolsNotUsed(node, 'count', [use({ name: 'my_shop', calls: 2, failed: 2 })])
    ).toHaveLength(1)
    expect(
      toolsNotUsed(node, 'count', [use({ name: 'my_shop', operation: 'add_record' })])
    ).toHaveLength(1)
    expect(toolsNotUsed(node, 'count', [use({ name: 'my_shop' })])).toEqual([])
    expect(toolsNotUsed(node, 'count', null)).toEqual([])
  })
})

describe('why a check did not pass', () => {
  it('keeps the words of the reviewer and drops those of the engine', () => {
    expect(
      workflowCheckReason(
        '检查未通过：没有查到新闻，也没有生成 Word 文件 JSON condition evaluated to false.',
        t
      )
    ).toBe('没有查到新闻，也没有生成 Word 文件')
    expect(workflowCheckReason('JSON condition evaluated to false.', t)).toBe(
      'The result did not meet the conditions.'
    )
    expect(workflowCheckReason(' Ungrounded claims to fix: A | B', t)).toBe(
      'No source was found for: A; B'
    )
    expect(workflowCheckReason('', t)).toBe('The reviewer did not say what is missing.')
  })
})
