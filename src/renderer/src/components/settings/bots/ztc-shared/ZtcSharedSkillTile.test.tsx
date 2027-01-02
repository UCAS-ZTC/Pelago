// @vitest-environment happy-dom
// The remove button of a shared skill: asks once more, removes, and offers to undo.
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as SharedBotClient from './ztc-shared-bot-client'
import type * as OrgClient from '../../../pelago-org/pelago-org-client'

type ToastOptions = { action?: { label: string; onClick: () => void } }

const mocks = vi.hoisted(() => ({
  remove: vi.fn(),
  rollback: vi.fn(),
  success: vi.fn<(text: string, options?: unknown) => void>(),
  error: vi.fn()
}))

vi.mock('./ztc-shared-bot-client', async (importOriginal) => ({
  ...(await importOriginal<typeof SharedBotClient>()),
  removeZtcSharedSkill: (...args: unknown[]) => mocks.remove(...args)
}))
vi.mock('@/components/pelago-org/pelago-org-client', async (importOriginal) => ({
  ...(await importOriginal<typeof OrgClient>()),
  rollbackPelagoAudit: (...args: unknown[]) => mocks.rollback(...args)
}))
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }))

import { ZtcSharedSkillTile } from './ZtcSharedSkillTile'

const SKILL = { name: 'Daily report', description: 'Write it.', folder: '/s/daily-report', entry: 'daily-report' }
const button = (): HTMLElement | null => document.querySelector('[data-ztc-shared-skill-remove]')

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

describe('ZtcSharedSkillTile', () => {
  it('removes after a second click and brings the skill back with Undo', async () => {
    mocks.remove.mockResolvedValue({ auditId: 'A-1' })
    mocks.rollback.mockResolvedValue({})
    const onChanged = vi.fn()
    render(<ZtcSharedSkillTile skill={SKILL} removable onChanged={onChanged} />)
    fireEvent.click(button()!)
    expect(mocks.remove).not.toHaveBeenCalled()
    fireEvent.blur(button()!)
    fireEvent.click(button()!)
    expect(mocks.remove).not.toHaveBeenCalled()
    fireEvent.click(button()!)
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1))
    expect(mocks.remove).toHaveBeenCalledWith('daily-report')
    const options = mocks.success.mock.calls[0]![1] as ToastOptions
    options.action!.onClick()
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2))
    expect(mocks.rollback).toHaveBeenCalledWith('A-1')
  })

  it('shows why it could not be removed', async () => {
    mocks.remove.mockRejectedValue(new Error('in use'))
    render(<ZtcSharedSkillTile skill={SKILL} removable />)
    fireEvent.click(button()!)
    fireEvent.click(button()!)
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('in use'))
  })

  it('has no button on another computer or for an older host', () => {
    const { rerender } = render(<ZtcSharedSkillTile skill={SKILL} removable={false} />)
    expect(button()).toBeNull()
    rerender(<ZtcSharedSkillTile skill={{ ...SKILL, entry: undefined }} removable />)
    expect(button()).toBeNull()
  })
})
