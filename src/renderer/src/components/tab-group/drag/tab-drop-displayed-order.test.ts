import { describe, expect, it } from 'vitest'
import {
  reorderWithinDisplayedOrder,
  reorderWithinVisibleDisplayedOrder,
  storedIndexForDisplayedDrop
} from './tab-drop-displayed-order'

// Stored [a, b, home, c] after a restore or a new tab; the bar draws the pinned Home first.
const stored = ['a', 'b', 'home', 'c']
const displayed = ['home', 'a', 'b', 'c']

describe('reorderWithinDisplayedOrder', () => {
  it('lands a tab dropped on the right of Home first after Home', () => {
    expect(reorderWithinDisplayedOrder(displayed, 'c', 'home', 'right')).toEqual([
      'home',
      'c',
      'a',
      'b'
    ])
  })

  it('keeps every stored id, ones without a tab included, when it moves one', () => {
    const withGhost = ['home', 'a', 'ghost', 'b']
    const next = reorderWithinDisplayedOrder(withGhost, 'b', 'home', 'right')
    expect(next).toEqual(['home', 'b', 'a', 'ghost'])
    expect([...(next ?? [])].sort()).toEqual([...withGhost].sort())
  })

  it('moves forward past the tab it was dropped on', () => {
    expect(reorderWithinDisplayedOrder(displayed, 'a', 'b', 'right')).toEqual([
      'home',
      'b',
      'a',
      'c'
    ])
  })

  it('changes nothing for a drop beside its own slot or on a tab outside the group', () => {
    expect(reorderWithinDisplayedOrder(displayed, 'a', 'home', 'right')).toBeNull()
    expect(reorderWithinDisplayedOrder(displayed, 'a', 'gone', 'left')).toBeNull()
  })
})

describe('storedIndexForDisplayedDrop', () => {
  it('puts a tab from another group dropped after Home ahead of the first tab drawn after Home', () => {
    expect(storedIndexForDisplayedDrop(stored, displayed, 'home', 'right')).toBe(0)
  })

  it('uses the drawn neighbour, and the end after the last tab', () => {
    expect(storedIndexForDisplayedDrop(stored, displayed, 'b', 'left')).toBe(1)
    expect(storedIndexForDisplayedDrop(stored, displayed, 'c', 'right')).toBe(4)
  })

  it('keeps stored indices when the stored order is what the bar draws', () => {
    const plain = ['home', 'a', 'b']
    expect(storedIndexForDisplayedDrop(plain, plain, 'a', 'right')).toBe(2)
    expect(storedIndexForDisplayedDrop(plain, plain, 'missing', 'left')).toBe(3)
  })

  it('places cross-group drops against visible neighbors when folded tabs sit in storage', () => {
    const storedWithFolded = ['home', 'fin-1', 'a', 'fin-2', 'b', 'fin-3']
    const visibleOnly = ['home', 'a', 'b']
    // Right of 'a' visibly lands ahead of 'b' (index 4), leaving fin-1/fin-2 intact.
    expect(storedIndexForDisplayedDrop(storedWithFolded, visibleOnly, 'a', 'right')).toBe(4)
    // Right of last visible tab 'b' lands at end (index 6).
    expect(storedIndexForDisplayedDrop(storedWithFolded, visibleOnly, 'b', 'right')).toBe(6)
  })
})

describe('reorderWithinVisibleDisplayedOrder', () => {
  const fullOrder = ['home', 'fin-1', 'a', 'fin-2', 'b', 'fin-3']
  const folded = new Set(['fin-1', 'fin-2', 'fin-3'])

  it('reorders visible tabs without losing any folded tab or changing folded tabs relative order', () => {
    const moveBLeftOfA = reorderWithinVisibleDisplayedOrder(fullOrder, 'b', 'a', 'left', folded)
    expect(moveBLeftOfA).not.toBeNull()
    expect(moveBLeftOfA!.filter((id) => !folded.has(id))).toEqual(['home', 'b', 'a'])
    expect(moveBLeftOfA!.filter((id) => folded.has(id))).toEqual(['fin-1', 'fin-2', 'fin-3'])
    expect([...moveBLeftOfA!].sort()).toEqual([...fullOrder].sort())

    const moveARightOfB = reorderWithinVisibleDisplayedOrder(fullOrder, 'a', 'b', 'right', folded)
    expect(moveARightOfB).not.toBeNull()
    expect(moveARightOfB!.filter((id) => !folded.has(id))).toEqual(['home', 'b', 'a'])
    expect(moveARightOfB!.filter((id) => folded.has(id))).toEqual(['fin-1', 'fin-2', 'fin-3'])
    expect([...moveARightOfB!].sort()).toEqual([...fullOrder].sort())
  })

  it('treats a visibly adjacent drop separated only by folded tabs as a no-op', () => {
    expect(reorderWithinVisibleDisplayedOrder(fullOrder, 'a', 'b', 'left', folded)).toBeNull()
    expect(reorderWithinVisibleDisplayedOrder(fullOrder, 'b', 'a', 'right', folded)).toBeNull()
  })
})
