// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ZtcSharedBotDefaults } from '../../../../../../shared/ztc-bots/ztc-shared-defaults-schema'

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => mocks.rpc(...args)
}))

import { extractGovernanceDetailHint } from '@/components/pelago-org/pelago-governance-detail-format'
import { ZtcSharedDefaultsSkillsPool } from './ZtcSharedDefaultsSkillsPool'

const SKILL = { entry: 'figma', name: 'Figma', description: 'Hand over', folder: '/s/skills/figma' }
const node = (botId: string, name: string, children: unknown[] = []) => ({ botId, name, children })

function pool(defaults: ZtcSharedBotDefaults, skill: Partial<typeof SKILL> = SKILL) {
  const onUpdated = vi.fn()
  render(
    <ZtcSharedDefaultsSkillsPool
      folder="/s"
      sharedSkills={[{ ...SKILL, entry: undefined, ...skill }]}
      isLocalHost
      offline={false}
      defaults={defaults}
      onUpdated={onUpdated}
    />
  )
  return onUpdated
}

const saves = (): unknown[] =>
  mocks.rpc.mock.calls.flatMap(([, method, params]) =>
    method === 'bots.shared.saveDefaults' ? [params.defaults] : []
  )
const open = async (): Promise<void> => {
  const trigger = await waitFor(() => {
    const button = document.querySelector<HTMLButtonElement>('[data-company-skill-audience="figma"]')
    expect(button?.disabled).toBe(false)
    return button!
  })
  fireEvent.keyDown(trigger, { key: 'Enter' })
  await screen.findByRole('menuitemcheckbox', { name: 'Whole company' })
}
const close = (): void => {
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
}
const pick = (name: string): void => {
  fireEvent.click(screen.getByRole('menuitemcheckbox', { name }))
}

beforeEach(() => {
  mocks.rpc.mockReset()
  mocks.rpc.mockImplementation(async (_target: unknown, method: string) =>
    method === 'bots.org.state'
      ? {
          departments: [
            { deptId: 'd-design', name: 'Design' },
            { deptId: 'd-sales', name: 'Sales' }
          ],
          tree: [node('b-chief', 'Chief', [node('b-anna', 'Anna')])]
        }
      : { defaults: { skillAudiences: [] } }
  )
})
afterEach(cleanup)

describe('whom a company skill is for, in the settings', () => {
  it('says whole company until something is chosen, and saves several choices as one', async () => {
    const onUpdated = pool({})
    await open()
    expect(screen.getByText('For: Whole company')).toBeTruthy()
    pick('Design')
    pick('Anna')
    expect(saves()).toEqual([])
    close()
    await waitFor(() =>
      expect(saves()).toEqual([
        { skillAudiences: [{ skill: 'figma', departmentIds: ['d-design'], employeeIds: ['b-anna'] }] }
      ])
    )
    await waitFor(() => expect(onUpdated).toHaveBeenCalledOnce())
  })

  it('shows the new choice as soon as the menu closes, and the old one again when saving fails', async () => {
    let fail: (error: Error) => void = () => {}
    const answer = mocks.rpc.getMockImplementation()!
    mocks.rpc.mockImplementation((...args: unknown[]) =>
      args[1] === 'bots.shared.saveDefaults'
        ? new Promise((_resolve, reject) => (fail = reject))
        : answer(...args)
    )
    pool({})
    await open()
    pick('Sales')
    close()
    expect(screen.getByText('For: Sales')).toBeTruthy()
    fail(new Error('busy'))
    expect(await screen.findByText('For: Whole company')).toBeTruthy()
  })

  it('keeps the path to the folder out of the card, as a hint on the name', () => {
    pool({})
    expect(screen.queryByText(SKILL.folder)).toBeNull()
    expect(screen.getByText('Figma').getAttribute('title')).toBe(SKILL.folder)
  })

  it('names those chosen, goes back to the whole company, and saves nothing that did not change', async () => {
    pool({ skillAudiences: [{ skill: 'figma', departmentIds: ['d-sales'], employeeIds: ['b-anna'] }] })
    expect(await screen.findByText('For: Sales, Anna')).toBeTruthy()
    await open()
    close()
    await open()
    pick('Whole company')
    close()
    await waitFor(() =>
      expect(saves()).toEqual([{ skillAudiences: [{ skill: 'figma', departmentIds: [], employeeIds: [] }] }])
    )
  })

  it('reads as a plain sentence on a request and in the record', () => {
    const t = ((_key: string, fallback: string, values: Record<string, string> = {}) =>
      fallback.replace(/\{\{(\w+)\}\}/g, (_all, name: string) => values[name] ?? '')) as never
    const summary = 'Set company skills: "Figma" for Design, Anna; "Handbook" for the whole company'
    expect(extractGovernanceDetailHint({ action: 'shared_defaults.set' }, summary, t)).toBe(
      'skill Figma for Design, Anna; skill Handbook for Whole company'
    )
  })

  it('says so when its department is gone, and offers nothing on a host that cannot save it', async () => {
    pool({ skillAudiences: [{ skill: 'figma', departmentIds: ['gone'], employeeIds: [] }] })
    expect(await screen.findByText(/^For: Nobody/)).toBeTruthy()
    cleanup()
    pool({}, { entry: undefined })
    expect(document.querySelector('[data-company-skill-audience]')).toBeNull()
  })
})
