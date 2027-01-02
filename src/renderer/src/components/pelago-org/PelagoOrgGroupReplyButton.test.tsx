// @vitest-environment happy-dom
// Who answers first in a channel: opened from the bar of the Organization page, closed with Esc, saved at once.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { resolvePelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'

const rpc = vi.hoisted(() => vi.fn(async () => ({})))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<object>()),
  callRuntimeRpc: rpc
}))

import { PelagoOrgGroupReplyButton } from './PelagoOrgGroupReplyButton'

afterEach(cleanup)

it('saves the choice and gives the focus back to its button', async () => {
  const onSaved = vi.fn(async () => {})
  render(
    <PelagoOrgGroupReplyButton
      target={{ kind: 'local' }}
      terms={resolvePelagoOrgTerminology(undefined, 'en')}
      chiefGroupTriage
      showLabel={false}
      onSaved={onSaved}
    />
  )
  const button = screen.getByRole('button', { name: 'Channel replies' })
  button.focus()
  fireEvent.click(button)
  const choice = await screen.findByRole('switch')
  expect(choice.getAttribute('aria-checked')).toBe('true')
  fireEvent.click(choice)
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
  expect(rpc).toHaveBeenCalledWith({ kind: 'local' }, 'bots.shared.saveDefaults', {
    defaults: { chiefGroupTriage: false }
  })
  fireEvent.keyDown(screen.getByRole('switch'), { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('switch')).toBeNull())
  await waitFor(() => expect(document.activeElement).toBe(button))
})
