// @vitest-environment happy-dom
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockCallRuntimeRpc = vi.hoisted(() => vi.fn())

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: mockCallRuntimeRpc
}))

import { PelagoEditorOfficeViewer } from './PelagoEditorOfficeViewer'

describe('PelagoEditorOfficeViewer SSH connectionId forwarding (R1-32)', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    vi.clearAllMocks()
    mockCallRuntimeRpc.mockResolvedValue({
      label: 'docs/spec.docx',
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      text: 'Remote SSH specification',
      pageCount: null
    })
  })

  it('forwards byteSource.target and byteSource.connectionId to pelago.artifacts.previewOffice', async () => {
    const { findByText } = render(
      <PelagoEditorOfficeViewer
        file={
          {
            id: 'ssh-file-1',
            filePath: '/srv/app/docs/spec.docx',
            relativePath: 'docs/spec.docx',
            worktreeId: 'ssh-wt-1',
            language: 'plaintext',
            mode: 'edit',
            isDirty: false
          } as never
        }
        byteSource={{
          target: { kind: 'local' },
          filePath: '/srv/app/docs/spec.docx',
          relativePath: 'docs/spec.docx',
          worktreeId: 'ssh-wt-1',
          connectionId: 'ssh-prod-1'
        }}
      />
    )

    expect(await findByText('Remote SSH specification')).toBeTruthy()
    await waitFor(() =>
      expect(mockCallRuntimeRpc).toHaveBeenCalledWith(
        { kind: 'local' },
        'pelago.artifacts.previewOffice',
        expect.objectContaining({
          filePath: '/srv/app/docs/spec.docx',
          worktreeId: 'ssh-wt-1',
          connectionId: 'ssh-prod-1'
        })
      )
    )
  })

  it('opens an XLSX preview with merged title rows, formulas, and multiple sheets without crashing', async () => {
    mockCallRuntimeRpc.mockResolvedValue({
      label: 'revenue.xlsx',
      mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      text: [
        '=== Sheet: 每日营业额 ===',
        '\tA\tB',
        '1\t2026年12月营业额\t2026年12月营业额',
        '2\t日期\t营业额',
        '[Format]\tdate(YYYY-MM-DD)\tcurrency(¥, #,###.##)',
        '3\t2026-12-01\t¥1,200.00',
        '4\t合计\t¥1,200.00 (=SUM(B3:B3))',
        '=== Sheet: 空表 ==='
      ].join('\n'),
      pageCount: null
    })
    const { findByText } = render(
      <PelagoEditorOfficeViewer
        file={
          {
            id: 'xlsx-file-1',
            filePath: '/work/revenue.xlsx',
            relativePath: 'revenue.xlsx',
            worktreeId: 'wt-1',
            language: 'plaintext',
            mode: 'edit',
            isDirty: false
          } as never
        }
      />
    )
    expect(await findByText('¥1,200.00 (=SUM(B3:B3))')).toBeTruthy()
    expect(await findByText('每日营业额')).toBeTruthy()
  })
})
