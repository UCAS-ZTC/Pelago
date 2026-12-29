// @vitest-environment happy-dom
// IDE Unified Composer keeps passwords back when bound to a local employee and leaves general coding unchanged.
import { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { resetKeptSecretsForTests } from '@/lib/kept-secrets/kept-secrets-state'
import type { Bot } from '../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn()
}))

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  callRuntimeRpc: mocks.rpc
}))

import { PelagoIdeUnifiedComposer } from './PelagoIdeUnifiedComposer'

const WORD = ['Tr1al', 'Only', '9931'].join('-')
const EMPLOYEE: Bot = {
  id: 'bot-dev',
  name: 'Dev Bot',
  hostId: LOCAL_EXECUTION_HOST_ID,
  folder: 'bot-dev',
  folderWorkspaceId: 'fw-dev',
  agent: 'pelago-direct',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'sess-dev',
  createdAt: 1,
  updatedAt: 1
}

function Harness({
  selectedBotId,
  onSubmit
}: {
  selectedBotId: string | null
  onSubmit: (payload: { prompt: string; contextBlocks: string }) => void
}): React.JSX.Element {
  const [draft, setDraft] = useState('')
  return (
    <TooltipProvider>
      <PelagoIdeUnifiedComposer
        worktreeId="repo-1::/repo"
        worktreePath="/repo"
        hostId={LOCAL_EXECUTION_HOST_ID}
        isGitWorkspace={true}
        draft={draft}
        agentMode="agent"
        executionTarget="local"
        selectedAgent="pelago-direct"
        availableAgents={['pelago-direct']}
        providers={[]}
        routeGroups={[]}
        activeModelSelection={null}
        defaultModelFabric={null}
        employeeBindingEnabled={true}
        employees={[EMPLOYEE]}
        selectedBotId={selectedBotId}
        onDraftChange={setDraft}
        onModeChange={vi.fn()}
        onExecutionTargetChange={vi.fn()}
        onModelSelect={vi.fn()}
        onAgentChange={vi.fn()}
        onSelectEmployee={vi.fn()}
        onSubmit={onSubmit}
        onReviewChanges={vi.fn()}
      />
    </TooltipProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  let next = 0
  mocks.rpc.mockImplementation(async (_target: unknown, method: string, params: { secrets?: unknown[] }) =>
    method === 'bots.vault.list'
      ? { available: true, protection: { kind: 'os-keychain' }, entries: [] }
      : method === 'bots.vault.keepSecrets'
        ? { refs: (params.secrets ?? []).map(() => `k${next++}abcdef`) }
        : {}
  )
})

afterEach(() => {
  cleanup()
  resetKeptSecretsForTests()
})

describe('PelagoIdeUnifiedComposer kept secrets', () => {
  it('submits a code instead of the password when an employee is assigned', async () => {
    const onSubmit = vi.fn()
    render(<Harness selectedBotId={EMPLOYEE.id} onSubmit={onSubmit} />)
    const input = screen.getByLabelText('Plan, Build, or describe a code change…') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: `ssh root@203.0.113.7\npassword: ${WORD}` } })
    fireEvent.click(screen.getByRole('button', { name: 'Send to AI Agent' }))

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]![0].prompt).toBe(
      'ssh root@203.0.113.7\npassword: \u3014Password k0abcdef\u3015'
    )
    expect(JSON.stringify(onSubmit.mock.calls)).not.toContain(WORD)
  })

  it('holds submit when keeping fails, preserves draft, and sends raw only when owner chooses as-is', async () => {
    const usual = mocks.rpc.getMockImplementation()!
    mocks.rpc.mockImplementation(async (target, method, params) => {
      if (method === 'bots.vault.keepSecrets') {
        throw new Error('locked')
      }
      return usual(target, method, params)
    })
    const onSubmit = vi.fn()
    render(<Harness selectedBotId={EMPLOYEE.id} onSubmit={onSubmit} />)
    const input = screen.getByLabelText('Plan, Build, or describe a code change…') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: `password: ${WORD}` } })
    fireEvent.click(screen.getByRole('button', { name: 'Send to AI Agent' }))

    await screen.findByText(/so the message was not sent/)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(input.value).toBe(`password: ${WORD}`)

    fireEvent.click(screen.getByRole('button', { name: 'Send it as it is' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit.mock.calls[0]![0].prompt).toBe(`password: ${WORD}`)
  })

  it('skips vault calls for plain prompts and when no employee is assigned', () => {
    const onSubmit = vi.fn()
    const { rerender } = render(<Harness selectedBotId={EMPLOYEE.id} onSubmit={onSubmit} />)
    const input = screen.getByLabelText('Plan, Build, or describe a code change…') as HTMLTextAreaElement
    fireEvent.change(input, { target: { value: 'Refactor router middleware' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send to AI Agent' }))
    expect(onSubmit).toHaveBeenCalledWith({ prompt: 'Refactor router middleware', contextBlocks: '' })
    expect(mocks.rpc).not.toHaveBeenCalled()

    onSubmit.mockClear()
    rerender(<Harness selectedBotId={null} onSubmit={onSubmit} />)
    fireEvent.change(input, { target: { value: `password: ${WORD}` } })
    fireEvent.click(screen.getByRole('button', { name: 'Send to AI Agent' }))
    expect(onSubmit).toHaveBeenCalledWith({ prompt: `password: ${WORD}`, contextBlocks: '' })
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})
