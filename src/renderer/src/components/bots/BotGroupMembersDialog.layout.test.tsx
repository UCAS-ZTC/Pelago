// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { BotGroupMembersDialog } from './BotGroupMembersDialog'

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [
    { id: 'b1', name: 'Alice', hostId: LOCAL_EXECUTION_HOST_ID },
    { id: 'b2', name: 'Bob', hostId: LOCAL_EXECUTION_HOST_ID }
  ]
}))
vi.mock('./use-bot-purposes', () => ({
  useBotPurposes: () => new Map()
}))
vi.mock('./use-bot-group-delete', () => ({
  useBotGroupDelete: () => vi.fn(async () => false)
}))

afterEach(() => {
  cleanup()
})

describe('BotGroupMembersDialog new group grid-rows constraint', () => {
  it('keeps grid-rows-[auto_auto_auto_minmax(3.5rem,1fr)] on DialogContent in new-group mode so Create/Cancel stay visible', () => {
    render(<BotGroupMembersDialog onClose={vi.fn()} />)
    const dialog = screen.getByRole('dialog')
    expect(dialog.className).toContain('grid-rows-[auto_auto_auto_minmax(3.5rem,1fr)]')
  })
})
