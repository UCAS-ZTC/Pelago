// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { translate } from '@/i18n/i18n'
import type { PelagoCompanyToolRequest } from '../../../../shared/ztc-bots/pelago-company-tool-request'
import { PelagoApprovalRequestRow } from './PelagoApprovalRequestRow'
import { approvalHeadline } from './pelago-approval-copy'
import { sensitiveReadProposal } from './pelago-approval-fixture'
import { companyToolAsk } from './pelago-company-tool-ask'

const SERVER: PelagoCompanyToolRequest = {
  kind: 'company_tool',
  draft: {
    kind: 'computer',
    name: 'Agent box',
    forWhom: { who: 'everyone' },
    host: '203.0.113.7',
    port: 22022,
    user: 'agent',
    signIn: 'password',
    use: 'free',
    secretRef: 'k3f9a2b7',
    howToUse: 'Build and test here.'
  },
  forWhomNames: [],
  secretGoesTo: '203.0.113.7',
  unknownHost: false,
  command: null,
  changes: null,
  sessionId: 'chat-1'
}

const proposal = (request: PelagoCompanyToolRequest) =>
  sensitiveReadProposal({
    action: 'company_tool.save',
    targetId: 'Agent box',
    summary: 'Backend words',
    payloadJson: JSON.stringify(request)
  })

function show(request: PelagoCompanyToolRequest) {
  const onDecide = vi.fn()
  const view = render(
    <PelagoApprovalRequestRow
      item={proposal(request)}
      taskTitle={null}
      canApproveMatter
      busyDecision={null}
      note=""
      onNoteChange={vi.fn()}
      onDecide={onDecide}
    />
  )
  act(() => {
    vi.advanceTimersByTime(1_050)
  })
  return { ...view, onDecide, text: view.container.textContent ?? '' }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the sheet to save a tool for the company', () => {
  it('says what it is, where the password goes, who may use it and whether it asks', () => {
    const { text, onDecide } = show(SERVER)
    expect(screen.getByRole('group', { name: 'Let the company use “Agent box”?' })).toBeTruthy()
    for (const words of [
      'Server',
      '203.0.113.7:22022',
      'agent',
      'Is sent to 203.0.113.7 only',
      'All employees, also those hired later',
      'No, employees use it without asking',
      'Build and test here.'
    ]) {
      expect(text).toContain(words)
    }
    expect(text).not.toContain('Backend words')
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Agree and try it once' }))
    fireEvent.click(screen.getByRole('button', { name: 'No' }))
    expect(onDecide.mock.calls).toEqual([['approved'], ['rejected']])
  })

  it('warns when the password goes to an address the owner never named', () => {
    show({ ...SERVER, unknownHost: true, secretGoesTo: 'other.example.com' })
    expect(screen.getByRole('alert').textContent).toContain('other.example.com was not in what you pasted')
  })

  it('shows the whole command of a tool that runs on this computer', () => {
    const { text } = show({
      ...SERVER,
      draft: {
        kind: 'tool_server',
        name: 'Box tools',
        forWhom: { who: 'departments', departmentIds: ['d1'] },
        run: { by: 'command', command: 'npx', args: ['-y', 'box-mcp'], env: { BOX_KEY: 'k3f9a2b7' } }
      },
      forWhomNames: ['Web'],
      secretGoesTo: null,
      command: 'npx -y box-mcp --root C:/work'
    })
    expect(text).toContain('npx -y box-mcp --root C:/work')
    expect(text).toContain('Is given to this program on this computer only')
    expect(text).toContain('Web')
  })

  it('names the tool that is changed, and is worded the same in every list', () => {
    const changed = proposal({ ...SERVER, changes: { id: 'v_1', name: 'Old box' } })
    expect(approvalHeadline(changed, translate)).toBe('Change the tool “Old box” of the company?')
    expect(companyToolAsk(changed, translate)?.brief).toBe('Server \u00b7 203.0.113.7:22022')
  })
})
