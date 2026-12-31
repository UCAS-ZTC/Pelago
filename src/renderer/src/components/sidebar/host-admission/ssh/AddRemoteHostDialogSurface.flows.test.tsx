// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  SshConfigHostSummary,
  SshTarget
} from '../../../../../../shared/remote-runtime/ssh/ssh-types'
import { AddRemoteHostDialog } from './AddRemoteHostDialogSurface'
import * as sshActions from './add-remote-host-ssh-actions'

const connectMock = vi.fn()

vi.mock('./RemoteSshConnectBrowseView', () => ({
  RemoteSshConnectBrowseView: ({
    phase,
    onCancel
  }: {
    phase: { kind: string; label: string; environmentId?: string }
    onCancel?: () => void
  }) => (
    <div data-testid="remote-browse-view">
      <span>{`${phase.kind}:${phase.label}:${phase.environmentId ?? ''}`}</span>
      <button type="button" onClick={onCancel}>
        Cancel browse
      </button>
    </div>
  )
}))

const SAVED_TARGET: SshTarget = {
  id: 'ssh-1',
  label: 'gpu-box',
  configHost: 'gpu-box',
  host: '10.0.0.5',
  port: 22,
  username: 'alice',
  allowRemoteCliControl: true
}

function installSshApi(overrides: Partial<typeof window.api.ssh> = {}) {
  const listTargets = vi.fn(async () => [] as SshTarget[])
  const addTarget = vi.fn(async () => ({ target: SAVED_TARGET, repoReadoptions: [] }))
  const listConfigHosts = vi.fn(async () => ({
    hosts: [
      {
        alias: 'gpu-box',
        hostname: '10.0.0.5',
        port: 22,
        username: 'alice',
        alreadyInOrca: false,
        previouslyRemoved: false
      },
      {
        alias: 'already-box',
        hostname: '10.0.0.6',
        port: 22,
        username: 'bob',
        alreadyInOrca: true,
        previouslyRemoved: false
      }
    ] satisfies SshConfigHostSummary[],
    totalHostCount: 2,
    newHostCount: 1,
    matchCount: 2,
    hasMore: false
  }))
  const resolveConfigHost = vi.fn(async ({ alias }: { alias: string }) => ({
    alias,
    hostname: '10.0.0.5',
    port: 2222,
    username: 'alice',
    identityFile: '~/.ssh/id_ed25519'
  }))

  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal preload ssh stub.
  window.api = {
    ...window.api,
    ssh: {
      listTargets,
      addTarget,
      listConfigHosts,
      resolveConfigHost,
      importConfig: vi.fn(async () => ({ targets: [], repoReadoptions: [] })),
      connect: vi.fn(async () => ({ ok: true })),
      ...overrides
    }
  } as unknown as typeof window.api
  return { listTargets, addTarget, listConfigHosts, resolveConfigHost }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(sshActions, 'connectSshTargetAndResolveEnvironment').mockImplementation(connectMock)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('AddRemoteHostDialog SSH host saving, config picker, and stale-async guards', () => {
  it('closes and returns to caller after saving when opened from an embedded caller without onWorkspaceOpened', async () => {
    installSshApi()
    const onOpenChange = vi.fn()
    const onSshTargetSaved = vi.fn()

    render(
      <AddRemoteHostDialog
        mode="ssh"
        onOpenChange={onOpenChange}
        onSshTargetSaved={onSshTargetSaved}
      />
    )

    fireEvent.change(screen.getByLabelText(/Host or alias/i), { target: { value: '10.0.0.5' } })
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(null)
    })
    expect(onSshTargetSaved).toHaveBeenCalledTimes(1)
    expect(connectMock).not.toHaveBeenCalled()
    expect(screen.queryByTestId('remote-browse-view')).toBeNull()
  })

  it('connects and browses when opened standalone with onWorkspaceOpened, and ignores stale connect results after close', async () => {
    installSshApi()
    let resolveConnect!: (value: { kind: 'managed'; environmentId: string }) => void
    connectMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveConnect = resolve
      })
    )
    const onOpenChange = vi.fn()
    const onWorkspaceOpened = vi.fn()

    const { rerender } = render(
      <AddRemoteHostDialog
        mode="ssh"
        onOpenChange={onOpenChange}
        onWorkspaceOpened={onWorkspaceOpened}
      />
    )

    fireEvent.change(screen.getByLabelText(/Host or alias/i), { target: { value: '10.0.0.5' } })
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))

    await waitFor(() => {
      expect(screen.getByTestId('remote-browse-view').textContent).toContain('connecting:')
    })

    // User closes dialog while first SSH connection is still in flight.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel browse' }))
    rerender(
      <AddRemoteHostDialog
        mode={null}
        onOpenChange={onOpenChange}
        onWorkspaceOpened={onWorkspaceOpened}
      />
    )

    // Reopen dialog cleanly and start a second connect that stays pending.
    let resolveSecond!: (value: { kind: 'managed'; environmentId: string }) => void
    connectMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveSecond = resolve
      })
    )
    rerender(
      <AddRemoteHostDialog
        mode="ssh"
        onOpenChange={onOpenChange}
        onWorkspaceOpened={onWorkspaceOpened}
      />
    )
    fireEvent.change(screen.getByLabelText(/Host or alias/i), { target: { value: '10.0.0.8' } })
    fireEvent.click(screen.getByRole('button', { name: /^Save$/i }))
    await waitFor(() => {
      expect(screen.getByTestId('remote-browse-view').textContent).toContain('connecting:')
    })

    // First (stale) connection resolves late — MUST NOT overwrite the active connecting state!
    await act(async () => {
      resolveConnect({ kind: 'managed', environmentId: 'env-stale' })
      await Promise.resolve()
    })

    expect(screen.getByTestId('remote-browse-view').textContent).not.toContain('env-stale')
    expect(screen.getByTestId('remote-browse-view').textContent).toContain('connecting:')

    // Cleanly settle the second connect.
    await act(async () => {
      resolveSecond({ kind: 'managed', environmentId: 'env-fresh' })
      await Promise.resolve()
    })
    expect(screen.getByTestId('remote-browse-view').textContent).toContain('env-fresh')
  })

  it('prefills the SSH form when choosing a host from ~/.ssh/config and disables hosts already in Pelago', async () => {
    const { addTarget } = installSshApi()
    render(<AddRemoteHostDialog mode="ssh" onOpenChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: /Fill from ~\/\.ssh\/config/i }))

    await waitFor(() => {
      expect(screen.getByText('gpu-box')).toBeTruthy()
    })

    const alreadyButton = screen.getByText('already-box').closest('button')
    expect(alreadyButton?.disabled).toBe(true)

    fireEvent.click(screen.getByText('gpu-box').closest('button')!)

    await waitFor(() => {
      expect((screen.getByLabelText(/^Label$/i) as HTMLInputElement).value).toBe('gpu-box')
      expect((screen.getByLabelText(/Host or alias/i) as HTMLInputElement).value).toBe('10.0.0.5')
    })
    // Choosing from config prefills for review instead of saving or connecting immediately.
    expect(addTarget).not.toHaveBeenCalled()
    expect(connectMock).not.toHaveBeenCalled()
  })

  it('normalizes legacy array responses and rejects malformed payloads in loadSshConfigHostsForPicker', async () => {
    const legacyHosts: SshConfigHostSummary[] = [
      {
        alias: 'legacy-1',
        hostname: '10.0.0.9',
        port: 22,
        username: 'dev',
        alreadyInOrca: false,
        previouslyRemoved: false
      }
    ]
    const legacyRes = await sshActions.loadSshConfigHostsForPicker(
      {
        listConfigHosts: vi.fn(async () => legacyHosts as never)
      } as never
    )
    expect(legacyRes.ok).toBe(true)
    if (legacyRes.ok) {
      expect(legacyRes.result.hosts).toHaveLength(1)
      expect(legacyRes.result.totalHostCount).toBe(1)
      expect(legacyRes.result.newHostCount).toBe(1)
      expect(legacyRes.result.hasMore).toBe(false)
    }

    const malformedRes = await sshActions.loadSshConfigHostsForPicker(
      {
        listConfigHosts: vi.fn(async () => ({ hosts: [], totalHostCount: 'bad' }) as never)
      } as never
    )
    expect(malformedRes.ok).toBe(false)
  })
})
