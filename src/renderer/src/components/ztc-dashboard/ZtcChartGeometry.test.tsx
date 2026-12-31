// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { axisLabelWidthPx, computeNiceCurrencyScale, pickAxisLabelIndices } from './ZtcChartGeometry'
import { ZtcInteractiveChart } from './ZtcInteractiveChart'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the money lines behind the bars', () => {
  it.each([
    [160, 200],
    [24, 30],
    [122.7, 150],
    [448, 500],
    [9.4, 10],
    [0.03, 0.04]
  ])('end just above a highest bar of $%d: $%d', (highest, top) => {
    const { max, ticks } = computeNiceCurrencyScale([1, highest].map((v) => Math.min(v, highest)))
    expect(max).toBe(top)
    expect(ticks[0]).toBe(0)
    expect(ticks.length).toBeGreaterThanOrEqual(4)
    expect(ticks.length).toBeLessThanOrEqual(6)
  })
})

describe('the names of the days', () => {
  const week = ['周一', '周二', '周三', '今天', '周五', '周六', '周日']

  it('are all there in a window 1280 wide', () => {
    expect(
      pickAxisLabelIndices({
        categories: week,
        gapPx: 360 / 7,
        labelPx: axisLabelWidthPx(week, 12),
        mustShow: '今天'
      })
    ).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  it('never lose today, however narrow it gets', () => {
    for (let width = 60; width < 700; width += 20) {
      const picked = pickAxisLabelIndices({
        categories: week,
        gapPx: width / 7,
        labelPx: axisLabelWidthPx(week, 12),
        mustShow: '今天'
      })
      expect(picked, `${width} px`).toContain(3)
    }
  })
})

describe('the spending chart', () => {
  let measured = { w: 0, h: 0 }
  let resized: () => void = () => {}
  const series = [
    { id: 'last', name: 'Last week', points: [{ x: 'Mon', y: 0 }, { x: 'Today', y: 0 }] },
    { id: 'this', name: 'This week', points: [{ x: 'Mon', y: 20 }, { x: 'Today', y: 160 }] }
  ]
  const draw = () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(update: () => void) {
          resized = update
        }
        observe(): void {}
        disconnect(): void {}
      }
    )
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => measured.w)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => measured.h)
    return render(
      <ZtcInteractiveChart
        chartType="bar"
        fillHeight
        niceTicks
        hideZeroBars
        highlightCategory="Today"
        series={series}
      />
    ).container
  }

  it('draws nothing for a day with nothing', () => {
    measured = { w: 560, h: 400 }
    const labels = [...draw().querySelectorAll('rect')].map((bar) => bar.getAttribute('aria-label'))
    expect(labels).toEqual(['This week Mon: 20', 'This week Today: 160'])
  })

  it('puts a bar that stands alone right over the name of its day', () => {
    measured = { w: 560, h: 400 }
    const container = draw()
    const middles = [...container.querySelectorAll('rect')].map(
      (bar) => Number(bar.getAttribute('x')) + Number(bar.getAttribute('width')) / 2
    )
    const names = ['Mon', 'Today'].map((day) =>
      Number([...container.querySelectorAll('text')].find((text) => text.textContent === day)!.getAttribute('x'))
    )
    expect(middles[0]).toBeCloseTo(names[0]!, 5)
    expect(middles[1]).toBeCloseTo(names[1]!, 5)
  })

  // What a browser's layout does with it still has to be seen in the real app.
  it('takes every new size, larger and smaller, and never holds its box open', () => {
    measured = { w: 600, h: 520 }
    const container = draw()
    const box = () => container.querySelector('svg')!.getAttribute('viewBox')
    expect(box()).toBe('0 0 600 520')
    for (const [w, h] of [
      [380, 300],
      [600, 520],
      [380, 300]
    ] as const) {
      measured = { w, h }
      act(() => resized())
      expect(box()).toBe(`0 0 ${w} ${h}`)
    }
    const drawing = container.querySelector('svg')!
    expect(drawing.parentElement!.className).toContain('absolute inset-0')
    expect(drawing.getAttribute('height') ?? drawing.style.height).toBe('')
  })
})
