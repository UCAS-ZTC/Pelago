// @vitest-environment happy-dom
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import { useAppStore } from '@/store/index'
import type { AutomationDraft } from './AutomationEditorDialog'
import { AutomationTemplateEmptyState } from './AutomationTemplateEmptyState'
import { defaultTaskEmployee, employeeTarget } from './automation-employee-target'
import { getEmployeeTaskTemplates } from './automation-employee-templates'
import { getAutomationTemplates, type AutomationTemplate } from './automation-templates'
import { useAutomationEditorActions } from './use-automation-editor-actions'

const catalog = vi.hoisted(() => ({ bots: [] as unknown[], enabled: true }))

vi.mock('@/lib/bot-catalog', async (original) => ({
  ...(await original<object>()),
  useBots: () => catalog.bots,
  useBotsEnabled: () => catalog.enabled
}))

function employee(id: string, extra: Partial<Bot> = {}): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the fields these helpers read.
  return { id, name: id, hostId: 'local', agent: 'pelago', paused: false, ...extra } as unknown as Bot
}

function openedDraft(template?: AutomationTemplate): AutomationDraft {
  const setDraft = vi.fn()
  const local = {
    editRequestRef: { current: 0 },
    draftRef: { current: null },
    setEditingAutomationId: vi.fn(),
    setEditingRowKey: vi.fn(),
    setEditingDestination: vi.fn(),
    setEditingHostStableKey: vi.fn(),
    setDraft,
    setDraftAtOpen: vi.fn(),
    setTargetEdited: vi.fn(),
    setCreateOpen: vi.fn()
  }
  const args = {
    store: { defaultAgent: 'codex', worktreesByRepo: {}, fetchWorktrees: vi.fn() },
    local,
    destination: { getDefaultTarget: () => ({ projectId: 'repo-1', workspaceId: 'tree-1' }) },
    destinationForm: { editDestinationControl: {}, editHostEntries: [] }
  }
  const { result } = renderHook(() =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: opening reads only the fields above.
    useAutomationEditorActions(args as unknown as Parameters<typeof useAutomationEditorActions>[0])
  )
  result.current.openCreateDialog(template)
  expect(local.setCreateOpen).toHaveBeenCalledWith(true)
  return setDraft.mock.calls[0][0]
}

const initialState = useAppStore.getState()

function setProjects(count: number): void {
  const repos = Array.from({ length: count }, (_, index) => ({ id: `repo-${index}` }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the number of projects matters here.
  useAppStore.setState({ repos } as unknown as Partial<typeof initialState>)
}

beforeEach(() => {
  catalog.bots = []
  catalog.enabled = true
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialState, true)
})

describe('who a new scheduled task is for', () => {
  it('picks someone who is at work', () => {
    expect(defaultTaskEmployee([])).toBeNull()
    expect(defaultTaskEmployee([employee('a', { paused: true })])).toBeNull()
    expect(defaultTaskEmployee([employee('a', { paused: true }), employee('b')])?.id).toBe('b')
  })

  it('keeps the choices already made when the employee changes', () => {
    const target = employeeTarget(employee('b'), {
      botId: 'a',
      runsIn: 'same',
      resultsTo: 'none',
      letBotReact: true
    } as AutomationDraft['bot'])
    expect(target.bot).toEqual({ botId: 'b', runsIn: 'same', resultsTo: 'none', letBotReact: true })
    expect(target.projectId).toBe('')
  })

  it('starts with an employee, so nobody needs a code project first', () => {
    catalog.bots = [employee('chief')]
    expect(openedDraft()).toMatchObject({ bot: { botId: 'chief' }, agentId: 'pelago', projectId: '' })

    const news = getEmployeeTaskTemplates().find((template) => template.id === 'employee-news')
    expect(openedDraft(news)).toMatchObject({
      bot: { botId: 'chief', runsIn: 'new', resultsTo: 'chat' },
      name: news?.name,
      preset: 'daily',
      time: '08:30'
    })
  })

  it('still starts with the project for templates about code, and when there are no employees', () => {
    catalog.bots = [employee('chief')]
    expect(openedDraft(getAutomationTemplates()[0])).toMatchObject({ bot: null, projectId: 'repo-1' })
    catalog.bots = []
    expect(openedDraft()).toMatchObject({ bot: null, projectId: 'repo-1' })
    catalog.bots = [employee('chief')]
    catalog.enabled = false
    expect(openedDraft()).toMatchObject({ bot: null, projectId: 'repo-1' })
  })
})

describe('the templates on an empty page', () => {
  it('offers everyday tasks, and code tasks only to people with a project', () => {
    catalog.bots = [employee('chief')]
    setProjects(0)
    const onOpenCreate = vi.fn()
    const { rerender } = render(<AutomationTemplateEmptyState onOpenCreate={onOpenCreate} />)
    const [first] = getEmployeeTaskTemplates()
    fireEvent.click(screen.getByText(first.label))
    expect(onOpenCreate).toHaveBeenCalledWith(first)
    expect(screen.queryByText(getAutomationTemplates()[0].label)).toBeNull()

    setProjects(1)
    rerender(<AutomationTemplateEmptyState onOpenCreate={onOpenCreate} />)
    expect(screen.getByText(getAutomationTemplates()[0].label)).toBeTruthy()
  })

  it('never shows an empty list', () => {
    setProjects(0)
    render(<AutomationTemplateEmptyState onOpenCreate={vi.fn()} />)
    expect(screen.queryByText(getEmployeeTaskTemplates()[0].label)).toBeNull()
    expect(screen.getByText(getAutomationTemplates()[0].label)).toBeTruthy()
  })
})
