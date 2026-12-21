// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getPelagoNavigationQuickActions } from '@/components/cmd-j/pelago-navigation-quick-actions'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { CreateStep } from './AddRepoCreateStep'
import { AddRepoLocalStartStep } from './AddRepoStartSteps'
import { getAddRepoLocalStartActions } from './add-repo-local-start-actions'

vi.mock('../../host-admission/ssh/AddRemoteHostDialog', () => ({
  AddRemoteHostDialog: ({ mode }: { mode: string | null }) =>
    mode ? <div data-testid="add-remote-host-modal">{mode}</div> : null
}))

beforeEach(() => {
  useAppStore.setState({
    settings: {
      ...getDefaultSettings('/tmp/pelago-ws-test'),
      pelagoCloudCompatEnabled: false,
      pelagoEnabledExternalAgents: []
    },
    activeModal: 'none',
    modalData: {}
  })
})

afterEach(() => {
  cleanup()
})

describe('Pelago Cursor-style Workspace Hub (WS-01..WS-07)', () => {
  it('omits the disabled server-SSH row from Local start actions', () => {
    const { secondaryActions } = getAddRepoLocalStartActions({
      onBrowse: vi.fn(),
      onOpenCloneStep: vi.fn(),
      onOpenRemoteStep: vi.fn(),
      onOpenCreateStep: vi.fn(),
      browseHostKind: 'runtime',
      offersServerSshHosts: true
    })
    expect(secondaryActions.some((a) => a.kind === 'remote')).toBe(false)
    expect(secondaryActions.every((a) => !a.disabled)).toBe(true)
  })

  it('switches cleanly between Local and Remote / Online tabs and gates Cloud VM', () => {
    const onOpenWorktree = vi.fn()
    const { rerender } = render(
      <Dialog open>
        <DialogContent>
          <AddRepoLocalStartStep
            repoCount={0}
            isAdding={false}
            addProjectBusyLabel={null}
            nestedScanInProgress={false}
            nestedScanId={null}
            onBrowse={vi.fn()}
            onOpenCloneStep={vi.fn()}
            onOpenRemoteStep={vi.fn()}
            onOpenCreateStep={vi.fn()}
            onOpenWorktreeComposer={onOpenWorktree}
            onStopNestedScan={vi.fn()}
          />
        </DialogContent>
      </Dialog>
    )
    expect(screen.getByText(/get started with Pelago/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /New isolated worktree/i }))
    expect(onOpenWorktree).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByRole('tab', { name: /Remote \/ Online/i }))
    expect(screen.getByText(/Add SSH host/i)).toBeTruthy()
    expect(screen.getByText(/Connect remote Pelago server/i)).toBeTruthy()
    expect(screen.queryByText(/Configure Cloud VM/i)).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Add SSH host/i }))
    expect(screen.getByTestId('add-remote-host-modal').textContent).toBe('ssh')

    useAppStore.setState((s) => ({
      settings: s.settings ? { ...s.settings, pelagoCloudCompatEnabled: true } : s.settings
    }))
    rerender(
      <Dialog open>
        <DialogContent>
          <AddRepoLocalStartStep
            repoCount={1}
            isAdding={false}
            addProjectBusyLabel={null}
            nestedScanInProgress={false}
            nestedScanId={null}
            initialTab="remote"
            onBrowse={vi.fn()}
            onOpenCloneStep={vi.fn()}
            onOpenRemoteStep={vi.fn()}
            onOpenCreateStep={vi.fn()}
            onStopNestedScan={vi.fn()}
          />
        </DialogContent>
      </Dialog>
    )
    expect(screen.getByText(/Configure Cloud VM/i)).toBeTruthy()
  })

  it('allows creating a plain local folder even when Git is unavailable', () => {
    const onCreate = vi.fn()
    const onKindChange = vi.fn()
    render(
      <Dialog open>
        <DialogContent>
          <CreateStep
            createName="notes"
            createParent="C:\\Projects"
            createKind="git"
            createError={null}
            isCreating={false}
            gitAvailability="unavailable"
            onNameChange={vi.fn()}
            onParentChange={vi.fn()}
            onKindChange={onKindChange}
            onPickParent={vi.fn()}
            onCreate={onCreate}
          />
        </DialogContent>
      </Dialog>
    )
    const submit = screen.getByRole('button', { name: /Create folder/i })
    expect((submit as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(submit)
    expect(onCreate).toHaveBeenCalledWith('folder')
  })

  it('exposes Open Folder, New Local Project, Clone Repo, and Connect Remote in Ctrl+K', () => {
    const actions = getPelagoNavigationQuickActions()
    const ids = new Set(actions.map((a) => a.id))
    expect(ids.has('pelago-open-folder')).toBe(true)
    expect(ids.has('pelago-new-local-project')).toBe(true)
    expect(ids.has('pelago-clone-repo')).toBe(true)
    expect(ids.has('pelago-connect-remote')).toBe(true)
  })
})
