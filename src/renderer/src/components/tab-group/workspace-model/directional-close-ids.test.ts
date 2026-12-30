import { describe, expect, it } from 'vitest'
import { directionalCloseIds } from './directional-close-ids'

// Stored [a, home, b]; the bar draws the bot's pinned Home first: [home, a, b].
const displayed = ['home', 'a', 'b']
const tabs = [
  { id: 'a', isPinned: false },
  { id: 'home', isPinned: true },
  { id: 'b', isPinned: false }
]

describe('directionalCloseIds', () => {
  it('closes every tab drawn right of Home', () => {
    expect(directionalCloseIds(displayed, tabs, 'home', 'right')).toEqual(['a', 'b'])
  })

  it('closes only what is drawn on that side, never the pinned Home', () => {
    expect(directionalCloseIds(displayed, tabs, 'a', 'right')).toEqual(['b'])
    expect(directionalCloseIds(displayed, tabs, 'b', 'left')).toEqual(['a'])
  })

  it('closes nothing for a tab the order does not hold', () => {
    expect(directionalCloseIds(displayed, tabs, 'gone', 'left')).toEqual([])
  })

  it('skips folded finished-task tabs on either side', () => {
    const withFoldedOrder = ['home', 'fin-1', 'a', 'fin-2', 'b', 'fin-3']
    const withFoldedTabs = [
      { id: 'home', isPinned: true },
      { id: 'fin-1', isPinned: false },
      { id: 'a', isPinned: false },
      { id: 'fin-2', isPinned: false },
      { id: 'b', isPinned: false },
      { id: 'fin-3', isPinned: false }
    ]
    const folded = new Set(['fin-1', 'fin-2', 'fin-3'])
    expect(directionalCloseIds(withFoldedOrder, withFoldedTabs, 'a', 'right', folded)).toEqual([
      'b'
    ])
    expect(directionalCloseIds(withFoldedOrder, withFoldedTabs, 'a', 'left', folded)).toEqual([])
    expect(directionalCloseIds(withFoldedOrder, withFoldedTabs, 'b', 'right', folded)).toEqual([])
    expect(directionalCloseIds(withFoldedOrder, withFoldedTabs, 'b', 'left', folded)).toEqual(['a'])
  })
})
