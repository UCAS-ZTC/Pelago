// @vitest-environment happy-dom
// The remove button of a shared skill: asks once more, removes, and offers to undo.
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as SharedBotClient from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import type * as OrgClient from '@/components/pelago-org/pelago-org-client'

type ToastOptions = { action?: { label: string; onClick: () => void } }

const mocks = vi.hoisted(() => ({
  remove: vi.fn(),
  rollback: vi.fn(),
  success: vi.fn<(text: string, options?: unknown) => void>(),
  error: vi.fn()
}))

vi.mock('@/components/settings/bots/ztc-shared/ztc-shared-bot-client', async (importOriginal) => ({
  ...(await importOriginal<typeof SharedBotClient>()),
  removeZtcSharedSkill: (...args: unknown[]) => mocks.remove(...args)
}))
vi.mock('@/components/pelago-org/pelago-org-client', async (importOriginal) => ({
  ...(await importOriginal<typeof OrgClient>()),
  rollbackPelagoAudit: (...args: unknown[]) => mocks.rollback(...args)
}))
vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }))

import { SharedSkillRemoveButton } from './SharedSkillRemoveButton'

const SKILL = { name: 'Daily report', description: 'Write it.', folder: '/s/daily-report', entry: 'daily-report' }
const button = (): HTMLElement | null => document.querySelector('[data-ztc-shared-skill-remove]')

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

describe('SharedSkillRemoveButton', () => {
  it('removes after a second click and brings the skill back with Undo', async () => {
    mocks.remove.mockResolvedValue({ auditId: 'A-1' })
    mocks.rollback.mockResolvedValue({})
    const onChanged = vi.fn()
    render(<SharedSkillRemoveButton skill={SKILL} onChanged={onChanged} />)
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
    render(<SharedSkillRemoveButton skill={SKILL} />)
    fireEvent.click(button()!)
    fireEvent.click(button()!)
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith('in use'))
  })

  it('has no button for a host that does not name the entry', () => {
    render(<SharedSkillRemoveButton skill={{ ...SKILL, entry: undefined }} />)
    expect(button()).toBeNull()
  })
})
