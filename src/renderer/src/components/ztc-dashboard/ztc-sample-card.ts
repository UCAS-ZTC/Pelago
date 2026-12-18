// Interactive demo card fixture so users can test charts, drill-downs, tables, and actions immediately.
import type { Translate } from '@/i18n/use-translate'

export function buildZtcDemoCardPayload(t: Translate): Record<string, unknown> {
  return {
    cardId: 'ztc-demo-command-metrics',
    shared: true,
    title: t('ztc.cards.demo.title', 'Bot Operations & Model Performance'),
    subtitle: t(
      'ztc.cards.demo.subtitle',
      'Interactive demo card — click any chart point, KPI tile, or table row to drill down'
    ),
    status: 'ok',
    span: 2,
    pinned: true,
    tags: ['demo', 'metrics', 'playbook-sample'],
    blocks: [
      {
        type: 'metrics',
        id: 'kpi-row',
        items: [
          {
            label: t('ztc.cards.demo.kpiCompleted', 'Tasks Completed'),
            value: '28',
            delta: t('ztc.cards.demo.kpiCompletedDelta', '+14% vs last wk'),
            trend: 'up',
            sparkline: [12, 15, 14, 19, 22, 25, 28],
            drillDown: {
              title: t('ztc.cards.demo.kpiCompletedTitle', 'Weekly Task Throughput'),
              subtitle: t(
                'ztc.cards.demo.kpiCompletedSub',
                '28 completed items across active bots'
              ),
              markdown: t(
                'ztc.cards.demo.kpiCompletedMd',
                '- **19** automated via event rules\n- **9** completed in interactive chats\n- Median turnaround: **2m 14s**'
              )
            }
          },
          {
            label: t('ztc.cards.demo.kpiAccuracy', 'Eval Accuracy'),
            value: '94.2%',
            delta: '+1.8%',
            trend: 'up',
            sparkline: [89.5, 90.2, 91.8, 92.4, 93.1, 94.2]
          },
          {
            label: t('ztc.cards.demo.kpiRoutines', 'Active Routines'),
            value: '6',
            delta: t('ztc.cards.demo.kpiRoutinesDelta', '0 failed'),
            trend: 'flat'
          }
        ]
      },
      {
        type: 'chart',
        id: 'perf-curve',
        title: t(
          'ztc.cards.demo.chartTitle',
          'Validation Loss & Latency Trend (click points to inspect)'
        ),
        chartType: 'line',
        height: 190,
        xLabel: t('ztc.cards.demo.xLabel', 'Checkpoint'),
        yLabel: t('ztc.cards.demo.yLabel', 'Score'),
        unit: '%',
        series: [
          {
            id: 'accuracy',
            name: t('ztc.cards.demo.seriesAccuracy', 'Accuracy'),
            colorToken: '1',
            points: [
              {
                x: 'v1.0',
                y: 86.4,
                drillDown: {
                  title: t('ztc.cards.demo.p1Title', 'Checkpoint v1.0 Baseline'),
                  subtitle: t('ztc.cards.demo.p1Sub', 'Accuracy 86.4%'),
                  markdown: t(
                    'ztc.cards.demo.p1Md',
                    'Initial baseline before shared memory & MCP tool unification.'
                  )
                }
              },
              { x: 'v1.1', y: 89.1 },
              {
                x: 'v1.2',
                y: 91.7,
                drillDown: {
                  title: t('ztc.cards.demo.p3Title', 'Checkpoint v1.2 — Shared Memory Enabled'),
                  subtitle: t('ztc.cards.demo.p3Sub', 'Accuracy 91.7% (+2.6%)'),
                  markdown: t(
                    'ztc.cards.demo.p3Md',
                    'Enabling Pelago Shared Memory eliminated repeated context drift across bots.'
                  )
                }
              },
              { x: 'v1.3', y: 92.9 },
              {
                x: 'v1.4',
                y: 94.2,
                drillDown: {
                  title: t('ztc.cards.demo.p5Title', 'Checkpoint v1.4 — Event-Driven Review Loop'),
                  subtitle: t('ztc.cards.demo.p5Sub', 'Accuracy 94.2% (best)'),
                  markdown: t(
                    'ztc.cards.demo.p5Md',
                    'Triggered `Reviewer Bot` automatically when `result.score < 93`, catching edge regressions.'
                  ),
                  actions: [
                    {
                      id: 'emit-demo-recheck',
                      label: t('ztc.cards.demo.recheckAction', 'Emit Recheck Event'),
                      kind: 'emit_event',
                      eventType: 'card.action',
                      payload: { checkpoint: 'v1.4', action: 'recheck' }
                    }
                  ]
                }
              }
            ]
          },
          {
            id: 'coverage',
            name: t('ztc.cards.demo.seriesPassRate', 'Pass Rate'),
            colorToken: '2',
            points: [
              { x: 'v1.0', y: 82 },
              { x: 'v1.1', y: 85.5 },
              { x: 'v1.2', y: 88.9 },
              { x: 'v1.3', y: 91.4 },
              { x: 'v1.4', y: 93.8 }
            ]
          }
        ]
      },
      {
        type: 'table',
        id: 'runs-table',
        title: t(
          'ztc.cards.demo.tableTitle',
          'Recent Runs (click header to sort, click row to inspect)'
        ),
        columns: [
          { key: 'run', label: t('ztc.cards.demo.colRun', 'Run') },
          { key: 'status', label: t('ztc.cards.demo.colStatus', 'Status') },
          { key: 'score', label: t('ztc.cards.demo.colScore', 'Score'), align: 'right' }
        ],
        rows: [
          {
            id: 'r1',
            cells: { run: 'nightly-eval-042', status: 'ok', score: 94.2 },
            badge: { column: 'status', tone: 'ok' },
            drillDown: {
              title: 'nightly-eval-042',
              subtitle: t('ztc.cards.demo.r1Sub', 'Passed all 128 benchmark prompts'),
              markdown: t(
                'ztc.cards.demo.r1Md',
                'Zero regressions detected. Ready to publish to main branch.'
              )
            }
          },
          {
            id: 'r2',
            cells: { run: 'nightly-eval-041', status: 'warn', score: 91 },
            badge: { column: 'status', tone: 'warn' },
            drillDown: {
              title: 'nightly-eval-041',
              subtitle: t('ztc.cards.demo.r2Sub', '2 flaky latency outliers'),
              markdown: t(
                'ztc.cards.demo.r2Md',
                'Investigated timeout on external search MCP tool and increased backoff.'
              )
            }
          }
        ]
      }
    ],
    actions: [
      {
        id: 'trigger-refresh-event',
        label: t('ztc.cards.demo.refreshAction', 'Emit Refresh Event'),
        variant: 'secondary',
        kind: 'emit_event',
        eventType: 'card.action',
        payload: { cardId: 'ztc-demo-command-metrics', requested: 'refresh' }
      }
    ]
  }
}
