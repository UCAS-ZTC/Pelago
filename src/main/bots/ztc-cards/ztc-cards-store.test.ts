import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ZTC_CARD_SHARED_OWNER_ID } from '../../../shared/ztc-cards/ztc-card-types'
import { closeBotsDbStores, handleBotsDbRequest } from '../db-worker/bots-db-worker-entry'
import { ZtcCardsStore } from './ztc-cards-store'

describe('ZtcCardsStore', () => {
  const dirs: string[] = []
  const stores: ZtcCardsStore[] = []

  function openTempStore() {
    const dir = mkdtempSync(join(tmpdir(), 'ztc-cards-store-'))
    dirs.push(dir)
    const dbPath = join(dir, 'bot-cards.sqlite')
    const store = ZtcCardsStore.open(dbPath)
    stores.push(store)
    return { store, dbPath }
  }

  afterEach(() => {
    closeBotsDbStores()
    while (stores.length > 0) {
      stores.pop()?.dispose()
    }
    while (dirs.length > 0) {
      rmSync(dirs.pop()!, { recursive: true, force: true })
    }
  })

  it('upserts, bumps version, enforces expectedVersion, and preserves pin/sortOrder', () => {
    const { store } = openTempStore()
    const first = store.upsert(
      {
        cardId: 'gpu-train',
        ownerBotId: 'bot-a',
        title: 'Training Curve',
        status: 'running',
        pinned: true,
        sortOrder: 10,
        tags: ['ml', 'nightly'],
        blocks: [
          {
            type: 'chart',
            id: 'loss',
            chartType: 'line',
            series: [{ id: 'val', name: 'Val Loss', points: [{ x: 'ep1', y: 1.42 }] }]
          }
        ]
      },
      1_000
    )
    expect(first.version).toBe(1)
    expect(first.pinned).toBe(true)
    expect(first.sortOrder).toBe(10)

    expect(() =>
      store.upsert(
        {
          cardId: 'gpu-train',
          ownerBotId: 'bot-a',
          title: 'Stale Write',
          blocks: [],
          expectedVersion: 99
        },
        1_100
      )
    ).toThrow(/version mismatch/i)

    const updated = store.upsert(
      {
        cardId: 'gpu-train',
        ownerBotId: 'bot-a',
        title: 'Training Curve v2',
        blocks: first.blocks,
        expectedVersion: 1
      },
      1_200
    )
    expect(updated.version).toBe(2)
    expect(updated.pinned).toBe(true)
    expect(updated.sortOrder).toBe(10)
    expect(updated.createdAt).toBe(1_000)
    expect(updated.updatedAt).toBe(1_200)
  })

  it('atomically patches chart points with drillDown, trims maxPoints, and creates missing series', () => {
    const { store } = openTempStore()
    store.upsert(
      {
        cardId: 'latency',
        ownerBotId: ZTC_CARD_SHARED_OWNER_ID,
        title: 'API P95 Latency',
        blocks: [
          {
            type: 'chart',
            id: 'p95',
            chartType: 'line',
            series: [{ id: 'us', name: 'US-East', points: [{ x: '10:00', y: 120 }] }]
          }
        ]
      },
      2_000
    )

    const patched = store.patchPoint(
      {
        cardId: 'latency',
        ownerBotId: ZTC_CARD_SHARED_OWNER_ID,
        seriesId: 'us',
        x: '10:05',
        y: 265,
        status: 'warn',
        drillDown: { title: '10:05 Spike', markdown: 'Checkout query regressed on shard-2.' }
      },
      2_100
    )
    expect(patched.status).toBe('warn')
    expect(patched.version).toBe(2)

    const replaced = store.patchPoint(
      {
        cardId: 'latency',
        ownerBotId: ZTC_CARD_SHARED_OWNER_ID,
        seriesId: 'us',
        x: '10:05',
        y: 140,
        maxPoints: 2
      },
      2_200
    )
    const added = store.patchPoint(
      {
        cardId: 'latency',
        ownerBotId: ZTC_CARD_SHARED_OWNER_ID,
        seriesId: 'us',
        x: '10:10',
        y: 118,
        maxPoints: 2
      },
      2_300
    )
    const chart = added.blocks[0]
    expect(chart?.type).toBe('chart')
    if (chart?.type === 'chart') {
      expect(chart.series[0]?.points.map((p) => [p.x, p.y])).toEqual([
        ['10:05', 140],
        ['10:10', 118]
      ])
    }
    expect(replaced.version).toBe(3)
    expect(added.version).toBe(4)
  })

  it('orders pinned cards first, filters by owner/shared/tag, prunes expired, and serves worker dispatch', () => {
    const { store, dbPath } = openTempStore()
    store.upsert(
      {
        cardId: 'shared-1',
        ownerBotId: ZTC_CARD_SHARED_OWNER_ID,
        title: 'Shared',
        tags: ['ops'],
        blocks: []
      },
      1_000
    )
    store.upsert(
      {
        cardId: 'bot-1',
        ownerBotId: 'bot-x',
        title: 'Pinned',
        pinned: true,
        tags: ['ops'],
        blocks: []
      },
      900
    )
    store.upsert(
      { cardId: 'expired', ownerBotId: 'bot-x', title: 'Old', expiresAt: 1_500, blocks: [] },
      1_000
    )

    const visible = store.list({ ownerBotId: 'bot-x', includeShared: true, tag: 'OPS' }, 2_000)
    expect(visible.map((c) => c.cardId)).toEqual(['bot-1', 'shared-1'])
    expect(store.pruneExpired(2_000)).toBe(1)

    store.dispose()
    const workerRes = handleBotsDbRequest({
      id: 1,
      store: 'cards',
      path: dbPath,
      op: 'list',
      args: [{ ownerBotId: 'bot-x', includeShared: false }, 2_000]
    })
    expect(workerRes.ok).toBe(true)
    if (workerRes.ok) {
      expect((workerRes.value as { cardId: string }[]).map((c) => c.cardId)).toEqual(['bot-1'])
    }
  })

  it('resets createdAt on expired card re-upsert and enforces patchPoint 8-series cap & metadata updates', () => {
    const { store } = openTempStore()
    store.upsert(
      { cardId: 'ephemeral', ownerBotId: 'bot-a', title: 'Old', expiresAt: 1_500, blocks: [] },
      1_000
    )
    const reborn = store.upsert(
      { cardId: 'ephemeral', ownerBotId: 'bot-a', title: 'New', blocks: [] },
      2_000
    )
    expect(reborn.createdAt).toBe(2_000)
    expect(reborn.updatedAt).toBe(2_000)
    expect(reborn.version).toBe(1)

    store.upsert(
      {
        cardId: 'multi',
        ownerBotId: ZTC_CARD_SHARED_OWNER_ID,
        title: 'Multi',
        updatedByBotId: 'bot-a',
        blocks: [
          {
            type: 'chart',
            id: 'c1',
            chartType: 'line',
            series: [{ id: 's0', name: 'S0', colorToken: '1', points: [] }]
          }
        ]
      },
      3_000
    )
    const colorUpdated = store.patchPoint(
      {
        cardId: 'multi',
        ownerBotId: ZTC_CARD_SHARED_OWNER_ID,
        seriesId: 's0',
        colorToken: '3',
        x: 't1',
        y: 10,
        updatedByBotId: 'bot-b'
      },
      3_100
    )
    expect(colorUpdated.updatedByBotId).toBe('bot-b')
    expect(
      colorUpdated.blocks[0]?.type === 'chart' && colorUpdated.blocks[0].series[0]?.colorToken
    ).toBe('3')

    for (let i = 1; i < 8; i += 1) {
      store.patchPoint(
        { cardId: 'multi', ownerBotId: ZTC_CARD_SHARED_OWNER_ID, seriesId: `s${i}`, x: 't1', y: i },
        3_100 + i
      )
    }
    expect(() =>
      store.patchPoint(
        { cardId: 'multi', ownerBotId: ZTC_CARD_SHARED_OWNER_ID, seriesId: 's8', x: 't1', y: 8 },
        3_200
      )
    ).toThrow(/maximum of 8 series/i)
  })

  it('says a card has no chart and how to add one, and adds it only when asked', () => {
    const { store } = openTempStore()
    const text = { type: 'markdown' as const, content: 'Only text' }
    store.upsert({ cardId: 'brief', ownerBotId: 'bot-a', title: 'Brief', blocks: [text] })
    const point = { cardId: 'brief', ownerBotId: 'bot-a', seriesId: 'sales', x: 'Mon', y: 4 }

    expect(() => store.patchPoint(point)).toThrow(
      /^Card "brief" has no chart yet\. `pelago bot card patch brief --series sales --x <label> --y <number> --create-chart` adds a line chart/
    )
    expect(() => store.patchPoint({ ...point, blockId: 'week' })).toThrow(/has no chart yet.*--block week --create-chart/)
    expect(store.get('bot-a', 'brief')).toMatchObject({ version: 1, blocks: [text] })

    const created = store.patchPoint({ ...point, seriesName: 'Sales', createChart: true })
    expect(created.blocks).toEqual([
      text,
      {
        type: 'chart',
        id: 'chart',
        chartType: 'line',
        series: [{ id: 'sales', name: 'Sales', points: [{ x: 'Mon', y: 4 }] }]
      }
    ])
    // Asking again uses the chart that is there now.
    const next = store.patchPoint({ ...point, x: 'Tue', y: 5, createChart: true })
    expect(next.blocks).toHaveLength(2)
    expect(next.blocks[1]).toMatchObject({ series: [{ points: [{ x: 'Mon' }, { x: 'Tue' }] }] })
  })

  it('lists the chart blocks when the named one is wrong, and never takes another block for a chart', () => {
    const { store } = openTempStore()
    const chart = (id?: string) => ({
      type: 'chart' as const,
      ...(id ? { id } : {}),
      chartType: 'bar' as const,
      series: []
    })
    store.upsert({
      cardId: 'kpi',
      ownerBotId: 'bot-a',
      title: 'KPI',
      blocks: [chart('week'), chart(), { type: 'markdown', id: 'notes', content: 'n' }]
    })
    const point = { cardId: 'kpi', ownerBotId: 'bot-a', seriesId: 's', x: 'Mon', y: 1 }
    expect(() => store.patchPoint({ ...point, blockId: 'month' })).toThrow(
      'Card "kpi" has no chart block "month". Its chart blocks: "week", (one without an id).'
    )
    expect(() => store.patchPoint({ ...point, blockId: 'notes', createChart: true })).toThrow(
      'Block "notes" on card "kpi" is not a chart.'
    )
    const added = store.patchPoint({ ...point, blockId: 'month', createChart: true })
    expect(added.blocks[3]).toMatchObject({ type: 'chart', id: 'month', chartType: 'line' })
  })

  it('adds no chart to a card that is full', () => {
    const { store } = openTempStore()
    const blocks = Array.from({ length: 16 }, () => ({ type: 'markdown' as const, content: 'x' }))
    store.upsert({ cardId: 'full', ownerBotId: 'bot-a', title: 'Full', blocks })
    expect(() =>
      store.patchPoint({ cardId: 'full', ownerBotId: 'bot-a', seriesId: 's', x: 'a', y: 1, createChart: true })
    ).toThrow(/maximum of 16 blocks/)
  })
})
