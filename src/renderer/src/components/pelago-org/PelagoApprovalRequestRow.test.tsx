// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { translate } from '@/i18n/i18n'
import pelagoEn from '../../../../shared/i18n/pelago-en.json'
import pelagoZhHant from '../../../../shared/i18n/pelago-zh-Hant.json'
import pelagoZh from '../../../../shared/i18n/pelago-zh.json'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { memoryNotesFields } from '../../../../shared/ztc-bots/pelago-memory-notes'
import { PelagoApprovalRequestRow } from './PelagoApprovalRequestRow'
import { describeApproval } from './pelago-approval-copy'
import { PROTECTED_PATH, sensitiveReadProposal } from './pelago-approval-fixture'
import {
  formatGovernanceReason,
  formatGovernanceRecordDisplay,
  isGovernanceProposalIrreversible
} from './pelago-governance-format'

function renderRow(
  item: PelagoGovernanceProposalRecord,
  taskTitle: string | null = null,
  canApproveMatter = true
) {
  const onDecide = vi.fn()
  const view = render(
    <PelagoApprovalRequestRow
      item={item}
      taskTitle={taskTitle}
      canApproveMatter={canApproveMatter}
      busyDecision={null}
      note=""
      onNoteChange={vi.fn()}
      onDecide={onDecide}
    />
  )
  act(() => {
    vi.advanceTimersByTime(1_050)
  })
  return { ...view, onDecide }
}

function execProposal(
  action: PelagoGovernanceProposalRecord['action'],
  payload: Record<string, unknown>
): PelagoGovernanceProposalRecord {
  return sensitiveReadProposal({
    action,
    targetId: 'target',
    summary: 'Backend English summary',
    reason: 'Backend English impact',
    payloadJson: JSON.stringify({ kind: 'exec_approval', action, ...payload })
  })
}

const NOTES = ['Ship on Mondays', 'Use the short logo', 'Ask legal about photos']

function memorySheet(
  texts: readonly string[] = NOTES,
  overrides: Partial<PelagoGovernanceProposalRecord> = {}
): PelagoGovernanceProposalRecord {
  return sensitiveReadProposal({
    action: 'department.memory.set',
    targetId: 'dept-1',
    summary: 'Suggest department memory',
    reason: null,
    delegationId: null,
    payloadJson: JSON.stringify({
      op: 'append',
      name: 'Web',
      ...memoryNotesFields(texts.map((text) => ({ text, sourceLabel: 'weekly plan', reason: null })))
    }),
    ...overrides
  })
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('PelagoApprovalRequestRow', () => {
  it('says what a command is for before it shows the command', () => {
    const command = 'python -c "print(1)"'
    const { container } = renderRow(
      execProposal('exec.shell', { command, purpose: 'Check that the totals in your table are right' })
    )
    const text = container.textContent ?? ''
    expect(text.indexOf('PurposeCheck that the totals')).toBeGreaterThan(-1)
    expect(text.indexOf('PurposeCheck that the totals')).toBeLessThan(text.indexOf(command))
    cleanup()
    expect(renderRow(execProposal('exec.shell', { command })).container.textContent).not.toContain('Purpose')
  })

  it('says who wants to read which protected file, for which task, and what each answer does', () => {
    const { container } = renderRow(sensitiveReadProposal(), 'Weekly health check')
    const text = container.textContent ?? ''
    expect(screen.getByText('Ops Lead wants to read a protected file')).toBeTruthy()
    expect(screen.getByText('Weekly health check')).toBeTruthy()
    expect(text).toContain('goes to the AI model Ops Lead uses')
    expect(text).toContain('Nothing runs.')
    expect(text.split(PROTECTED_PATH)).toHaveLength(2)
  })

  it('leaves out internal prefixes, backend English, and the vault-proxy label', () => {
    const { container } = renderRow(sensitiveReadProposal())
    const text = container.textContent ?? ''
    expect(text).not.toContain('secret_read:')
    expect(text).not.toContain('Founder approval')
    expect(text).not.toContain('Vault Proxy')
    expect(text).not.toContain('fingerprint')
    expect(container.querySelector('[data-pelago-irreversible-badge]')).toBeNull()
  })

  it('keeps the raw record behind Inspect', () => {
    const { container } = renderRow(sensitiveReadProposal())
    expect(container.querySelector('details')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Inspect/i }))
    expect(container.querySelector('details')?.open).toBe(false)
    expect(container.querySelector('details')?.textContent).toContain('fingerprint')
  })

  it('always shows the command and its folder before a decision', () => {
    const { container, onDecide } = renderRow(
      execProposal('exec.shell', {
        toolName: 'run_shell',
        command: 'npm run deploy',
        cwd: '/srv/app',
        irreversible: true
      })
    )
    expect(screen.getByText('Ops Lead asks to go ahead with a step')).toBeTruthy()
    expect(container.querySelector('pre')?.textContent).toBe('npm run deploy')
    expect(screen.getByText('/srv/app')).toBeTruthy()
    expect(container.querySelector('[data-pelago-irreversible-badge]')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Reject$/i }))
    expect(onDecide).toHaveBeenCalledWith('rejected')
  })

  it('shows a long command once, not a shortened copy above it', () => {
    const command = `node build.mjs ${'--flag '.repeat(40)}end`
    const { container } = renderRow({
      ...execProposal('exec.shell', { toolName: 'run_shell', command }),
      targetId: command.slice(0, 120)
    })
    expect(container.querySelector('pre')?.textContent).toBe(command)
    expect((container.textContent ?? '').split('node build.mjs')).toHaveLength(2)
  })

  it('offers the whole matter first, says what that allows, and still lets one request through alone', () => {
    const command = { toolName: 'run_shell', command: 'npm test', irreversible: true }
    const { container, onDecide } = renderRow(
      execProposal('exec.shell', { ...command, matterScope: 'work' })
    )
    expect(container.textContent).toContain('Covers everyone working on this task')
    fireEvent.click(screen.getByRole('button', { name: 'Approve this matter' }))
    expect(onDecide).toHaveBeenLastCalledWith('approved', 'matter')
    fireEvent.click(screen.getByRole('button', { name: 'Just this once' }))
    expect(onDecide).toHaveBeenLastCalledWith('approved')
    cleanup()

    const alone = renderRow(execProposal('exec.shell', command))
    expect(alone.container.textContent).not.toContain('Whole matter')
    expect(screen.queryByRole('button', { name: 'Just this once' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(alone.onDecide).toHaveBeenLastCalledWith('approved')
  })

  it('names the larger task a whole-matter approval covers', () => {
    const payload = { command: 'npm test', matterScope: 'work', matterTaskTitle: 'Publish the site' }
    const { container } = renderRow({ ...execProposal('exec.shell', payload), delegationId: 'D-1' })
    expect(container.textContent).toContain('larger task "Publish the site"')
  })

  it('does not offer the whole matter for another computer, which would refuse it', () => {
    const payload = { command: 'npm test', matterScope: 'work' }
    const { onDecide } = renderRow(execProposal('exec.shell', payload), null, false)
    expect(screen.queryByRole('button', { name: /Just this once/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(onDecide).toHaveBeenCalledWith('approved')
  })

  it('shows all of a long command', () => {
    const command = `node build.mjs ${'--page intro '.repeat(100)}--last-option`
    const { container } = renderRow(execProposal('exec.shell', { command }))
    expect(container.textContent).toContain('--last-option')
  })

  it('promises a restore only when the file change can be restored', () => {
    const file = { toolName: 'write_file', displayPath: 'src/a.ts' }
    renderRow(execProposal('exec.file_write', { ...file, irreversible: false }))
    expect(screen.getByText(/you can restore it/)).toBeTruthy()
    cleanup()
    renderRow(execProposal('exec.file_write', { ...file, irreversible: true }))
    expect(screen.queryByText(/you can restore it/)).toBeNull()
    expect(screen.getByText(/cannot be restored automatically/)).toBeTruthy()
  })

  it('keeps the reason an employee gave for a company change', () => {
    renderRow(
      sensitiveReadProposal({
        action: 'shared_soul.set',
        targetId: 'global',
        summary: 'Update shared SOUL',
        reason: 'Align team tone',
        payloadJson: JSON.stringify({ text: '# Tone' })
      })
    )
    expect(screen.getByText('Align team tone')).toBeTruthy()
    expect(screen.getByText('Update Shared SOUL · Tone')).toBeTruthy()
  })

  it('lists every note of a memory sheet and saves them all with one answer', () => {
    const { container, onDecide } = renderRow(memorySheet())
    expect(container.textContent).toContain(
      'Ops Lead suggests saving work experience to the memory of Web (3)'
    )
    for (const note of NOTES) {
      expect((container.textContent ?? '').split(note)).toHaveLength(2)
    }
    fireEvent.click(screen.getByRole('button', { name: 'Save 3 selected' }))
    expect(onDecide).toHaveBeenCalledWith('approved')
  })

  it('leaves out the notes the owner unticks, and saves nothing when none is left', () => {
    const { onDecide } = renderRow(memorySheet())
    fireEvent.click(screen.getByRole('checkbox', { name: /short logo/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 selected' }))
    expect(onDecide).toHaveBeenLastCalledWith('approved', undefined, [0, 2])
    fireEvent.click(screen.getByRole('checkbox', { name: /Mondays/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /legal/ }))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save 0 selected' }).disabled).toBe(
      true
    )
  })

  it('needs no ticking for a single note, also one written by an older version', () => {
    const old = memorySheet([], {
      payloadJson: JSON.stringify({
        source: 'combat_memory_consolidation',
        op: 'append',
        name: 'Web',
        text: 'Ship on Mondays'
      })
    })
    for (const item of [memorySheet(NOTES.slice(0, 1)), old]) {
      const { container, onDecide } = renderRow(item)
      expect(container.textContent).toContain('Ship on Mondays')
      expect(screen.queryByRole('checkbox')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
      expect(onDecide).toHaveBeenCalledWith('approved')
      cleanup()
    }
  })

  it('shows why a manager passed the request on', () => {
    renderRow(memorySheet(NOTES, { decisionNote: 'Lead: not my area' }))
    expect(screen.getByText('Lead: not my area')).toBeTruthy()
  })

  it('uses the same label in inboxes that list approvals', () => {
    expect(formatGovernanceRecordDisplay(sensitiveReadProposal(), translate).title).toBe(
      `Read Protected File · ${PROTECTED_PATH}`
    )
  })

  it('shows the old and the new model of an employee whose default model would change', () => {
    const request = (payload: Record<string, unknown>) =>
      sensitiveReadProposal({
        action: 'bot.configure',
        targetId: 'bot-qa',
        summary: 'Configure QA (default model: old -> new)',
        reason: null,
        payloadJson: JSON.stringify({ botId: 'bot-qa', ...payload })
      })
    renderRow(
      request({
        modelChange: {
          before: { agent: 'pelago-direct', providerId: 'prov-1', model: 'deepseek-chat', effort: 'high' },
          after: { agent: 'claude', model: 'claude-sonnet-4-6' }
        }
      })
    )
    expect(
      screen.getByText(
        'Pelago Direct / prov-1 / deepseek-chat (Effort: high) -> Claude / claude-sonnet-4-6 (Effort: not set)'
      )
    ).toBeTruthy()
    cleanup()
    // A request from before this was recorded, or one that keeps the model.
    renderRow(request({ paused: true }))
    expect(screen.queryByText('Model')).toBeNull()
  })

  it('lets the owner allow an address of a saved service for good through the same 2-step confirmation, on their own computer only', () => {
    const call = { method: 'POST', address: 'https://api.exa.ai/search' }
    const request = (standingCall?: unknown) =>
      sensitiveReadProposal({
        targetId: 'Exa@api.exa.ai',
        delegationId: null,
        payloadJson: JSON.stringify({
          kind: 'exec_approval',
          toolName: 'vault_http_request',
          argsPreview: 'POST https://api.exa.ai/search',
          ...(standingCall ? { matterScope: 'service', standingCall } : {})
        })
      })
    const triggerName = "Don't ask about this again"
    const { container, onDecide } = renderRow(request(call))
    expect(container.querySelector('[data-pelago-standing-confirm]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: triggerName }))
    expect(onDecide).not.toHaveBeenCalled()
    expect(container.textContent).toContain('can send to https://api.exa.ai/search (POST) without asking')
    fireEvent.click(screen.getByRole('button', { name: 'Keep asking' }))
    expect(onDecide).not.toHaveBeenCalled()
    expect(container.querySelector('[data-pelago-standing-confirm]')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: triggerName }))
    fireEvent.click(screen.getByRole('button', { name: "Yes, don't ask again" }))
    expect(onDecide).toHaveBeenCalledWith('approved', 'address')
    cleanup()
    for (const other of [undefined, { ...call, method: 'DELETE' }]) {
      renderRow(request(other))
      expect(screen.queryByRole('button', { name: triggerName })).toBeNull()
      cleanup()
    }
    renderRow(request(call), null, false)
    expect(screen.queryByRole('button', { name: triggerName })).toBeNull()
  })

  it('shows read-only chat-scoped copy and no irreversible badge for external_read approvals across en/zh/zh-Hant', () => {
    const targetFolder = 'D:\\Desktop\\pelago\\sample-project'
    const proposal = execProposal('exec.shell', {
      toolName: 'run_shell',
      command: `git -C "${targetFolder}" status`,
      irreversible: false,
      externalReadGrant: { kind: 'dir', path: targetFolder }
    })
    expect(isGovernanceProposalIrreversible(proposal)).toBe(false)
    const { container } = renderRow(proposal)
    expect(container.querySelector('[data-pelago-irreversible-badge]')).toBeNull()
    expect(container.textContent).toContain(
      `View contents of ${targetFolder} (read-only), and won't ask again in this chat.`
    )
    const makeT =
      (catalog: Record<string, unknown>) =>
      (key: string, fallback: string, vars?: Record<string, unknown>): string => {
        let cur: unknown = catalog
        for (const part of key.split('.')) {
          cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[part] : undefined
        }
        const tpl = typeof cur === 'string' ? cur : fallback
        return tpl.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? ''))
      }
    expect(describeApproval(proposal, false, makeT(pelagoEn)).approveEffect).toBe(
      `View contents of ${targetFolder} (read-only), and won't ask again in this chat.`
    )
    expect(describeApproval(proposal, false, makeT(pelagoZh)).approveEffect).toBe(
      `看 ${targetFolder} 里的内容（只看不改），本次对话内不再问。`
    )
    expect(describeApproval(proposal, false, makeT(pelagoZhHant)).approveEffect).toBe(
      `查看 ${targetFolder} 裡的內容（只看不改），本次對話內不再問。`
    )
  })

  it('shows reversible chat-scoped copy and no irreversible badge for external_write folder & file approvals across en/zh/zh-Hant', () => {
    const targetFolder = 'D:\\Desktop\\pelago\\2026情人节活动策划'
    const targetFile = 'D:\\Desktop\\pelago\\2026情人节活动策划\\预算明细.xlsx'
    const makeT =
      (catalog: Record<string, unknown>) =>
      (key: string, fallback: string, vars?: Record<string, unknown>): string => {
        let cur: unknown = catalog
        for (const part of key.split('.')) {
          cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[part] : undefined
        }
        const tpl = typeof cur === 'string' ? cur : fallback
        return tpl.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? ''))
      }

    const dirProposal = execProposal('exec.file_write', {
      toolName: 'edit_spreadsheet',
      targetPath: targetFile,
      displayPath: targetFile,
      irreversible: false,
      externalWriteGrant: { kind: 'dir', path: targetFolder }
    })
    expect(isGovernanceProposalIrreversible(dirProposal)).toBe(false)
    const { container } = renderRow(dirProposal)
    expect(container.querySelector('[data-pelago-irreversible-badge]')).toBeNull()
    expect(describeApproval(dirProposal, false, makeT(pelagoEn)).approveEffect).toBe(
      `Edit files in ${targetFolder}. Every change can be undone, and won't ask again in this chat.`
    )
    expect(describeApproval(dirProposal, false, makeT(pelagoZh)).approveEffect).toBe(
      `改 ${targetFolder} 里的文件，每次改动都能撤销，本次对话内不再问。`
    )
    expect(describeApproval(dirProposal, false, makeT(pelagoZhHant)).approveEffect).toBe(
      `修改 ${targetFolder} 裡的檔案，每次改動都能撤銷，本次對話內不再問。`
    )

    cleanup()
    const fileProposal = execProposal('exec.file_write', {
      toolName: 'write_file',
      targetPath: targetFile,
      displayPath: targetFile,
      irreversible: false,
      externalWriteGrant: { kind: 'file', path: targetFile }
    })
    expect(isGovernanceProposalIrreversible(fileProposal)).toBe(false)
    expect(describeApproval(fileProposal, false, makeT(pelagoZh)).approveEffect).toBe(
      `改文件 ${targetFile}，每次改动都能撤销，本次对话内不再问。`
    )
    expect(describeApproval(fileProposal, false, makeT(pelagoZhHant)).headline).toContain(targetFile)
  })

  it('localizes snapshot-failure irreversible external write reason and shows irreversible badge', () => {
    const proposal = execProposal('exec.file_write', {
      toolName: 'edit_spreadsheet',
      targetPath: 'D:\\Budget\\val.xlsx',
      displayPath: 'D:\\Budget\\val.xlsx',
      irreversible: true,
      impactSummary: 'Could not save a backup before editing; this change cannot be undone.'
    })
    expect(isGovernanceProposalIrreversible(proposal)).toBe(true)
    const { container } = renderRow(proposal)
    expect(container.querySelector('[data-pelago-irreversible-badge]')).not.toBeNull()
    const localizedReason = formatGovernanceReason(
      'Could not save a backup before editing; this change cannot be undone.',
      false,
      (k, fallback) =>
        k === 'ztc.org.proposals.impactSnapshotFailedNoUndo'
          ? pelagoZh.ztc.org.proposals.impactSnapshotFailedNoUndo
          : fallback
    )
    expect(localizedReason).toContain('没能先留备份')
    expect(localizedReason).toContain('不能撤销')
    expect(formatGovernanceRecordDisplay(proposal, (_k, fb) => fb).actionLabel).toBeTruthy()
  })
})
