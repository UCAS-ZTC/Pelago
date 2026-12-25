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
})
